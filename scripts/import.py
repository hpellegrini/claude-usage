#!/usr/bin/env python3
"""Reconstrói o uso anterior à faixa a partir das conversas salvas.

  python3 import.py 2026-12-01      (no Windows: py import.py 2026-12-01)

Só lê ~/.claude/projects e o histórico de % do app; grava ~/.claude/uso-claude/AAAA-MM.import.jsonl,
refeito do zero a cada vez. O que a faixa já mediu fica de fora.
"""
import collections, datetime as dt, glob, json, os, re, sys

HOME = os.path.expanduser('~')
CLAUDE = os.environ.get('CLAUDE_CONFIG_DIR') or f'{HOME}/.claude'
OUT = f'{CLAUDE}/uso-claude'
# Onde o app guarda as % lidas: Mac, Windows e Windows pela loja. Sem o arquivo, importa sem elas.
APP = [f'{HOME}/Library/Application Support/Claude', f"{os.environ.get('APPDATA', HOME)}/Claude",
       *glob.glob(f"{os.environ.get('LOCALAPPDATA', HOME)}/Packages/Claude_*/LocalCache/Roaming/Claude")]
WEEK = 7 * 86400
GAP = 300  # pausa maior que isso é espera, não trabalho
# US$/milhão: entrada, releitura do cache, saída (platform.claude.com/docs, 22/12/2026)
PRICE = {'opus-5-6': (4, .2, 20), 'opus-5-5': (4, .2, 20), 'sonnet-5-6': (2, .1, 10), 'sonnet-5-5': (2, .1, 10), 'haiku-5-5': (.1, .01, .5)}

ts = lambda s: dt.datetime.fromisoformat(s.replace('Z', '+00:00')).timestamp()
day = lambda t: dt.datetime.fromtimestamp(t).date()
iso = lambda t: dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')

def cost(model, u):
    p = PRICE.get(model.replace('claude-', ''))
    if not p:
        return None
    write = u.get('cache_creation_input_tokens') or 0
    hour = (u.get('cache_creation') or {}).get('ephemeral_1h_input_tokens') or 0
    read = u.get('cache_read_input_tokens') or 0
    big = 5 if model.endswith('haiku-5-5') and u['input_tokens'] + write + read > 100_000 else 1
    fast = 2 if u.get('speed') == 'fast' else 1
    return big * fast * ((u['input_tokens'] + hour * 2 + (write - hour) * 1.25) * p[0] + read * p[1] + u['output_tokens'] * p[2]) / 1e6

def human(d):
    if d.get('type') != 'user' or d.get('isMeta'):
        return False
    c = d['message'].get('content')
    return not (isinstance(c, list) and any(x.get('type') == 'tool_result' for x in c))

def project(cwd):
    cwd = (cwd or '').replace('\\', '/').rstrip('/')
    if not cwd or '/scratch-workspaces/' in cwd:
        return None
    m = re.match(re.escape(HOME.replace('\\', '/')) + r'/Developer/([^/]+)', cwd)
    return m.group(1) if m else cwd.split('/')[-1]

def load(since):
    replies, times, names, folders = {}, collections.defaultdict(dict), {}, {}
    running = set()  # resposta ainda em andamento: fica para a próxima importação
    for f in glob.glob(f'{glob.escape(CLAUDE)}/projects/**/*.jsonl', recursive=True):
        if os.path.getmtime(f) < since:
            continue
        turn, prev, latest = None, None, None
        for line in open(f, encoding='utf-8', errors='replace'):
            try:
                d = json.loads(line)
            except ValueError:
                continue
            s = d.get('sessionId')
            if d.get('type') == 'custom-title':
                names[s] = d.get('customTitle')
            elif d.get('type') == 'ai-title':
                names.setdefault(s, d.get('aiTitle'))
            if d.get('type') not in ('user', 'assistant') or not d.get('timestamp'):
                continue
            t, side = ts(d['timestamp']), bool(d.get('isSidechain')) or '/subagents/' in f.replace('\\', '/')
            folders.setdefault(s, project(d.get('cwd')))
            if human(d) and not side:
                turn = d['uuid']
            elif prev and 0 < t - prev <= GAP and not side and t >= since:
                times[(s, turn, day(t))][d['uuid']] = (prev, t)
            prev = t
            if not side:
                latest = (s, turn, t)
            u = d.get('message', {}).get('usage') if d['type'] == 'assistant' else None
            if not u or t < since or d['message']['model'].startswith('<'):
                continue
            # A mesma resposta ocupa várias linhas e é copiada nas conversas ramificadas: vale uma vez.
            k, old = d['message']['id'], replies.get(d['message']['id'])
            if old is None or u['output_tokens'] > old['u']['output_tokens']:
                replies[k] = {'t': t, 's': s, 'turn': turn, 'side': side, 'm': d['message']['model'], 'u': u}
        if latest and latest[2] > dt.datetime.now().timestamp() - 120:
            running.add(latest[:2])
    return replies, times, names, folders, running

def measured():
    """Os trechos de cada conversa que a faixa já mediu, e o último reset semanal que o servidor informou."""
    spans, last = collections.defaultdict(list), (0, None)
    out = glob.escape(OUT)
    # Um arquivo por mês (primeiras versões) e um por conversa.
    for f in glob.glob(f'{out}/????-??.jsonl') + glob.glob(f'{out}/????-??/*.jsonl'):
        for line in open(f, encoding='utf-8', errors='replace'):
            try:
                r = json.loads(line)
            except ValueError:
                continue
            spans[r['s']].append(((r['t'] - r['ms'] - r.get('q', 0)) / 1000, r['t'] / 1000))
            if r.get('r7'):
                last = max(last, (r['t'], r['r7']))
    return spans, last[1] and round(ts(last[1]) / 60) * 60

def readings(recs, since, anchor):
    """As % lidas pelo app. Entre duas leituras distantes, a subida é repartida pelo custo de cada dia."""
    path = next((f'{a}/plan-usage-history.json' for a in APP if os.path.exists(f'{a}/plan-usage-history.json')), None)
    if not path or not anchor:
        print('sem as % da semana:', 'histórico do app não encontrado' if anchor else 'falta a faixa medir ao menos uma resposta (ela traz o dia do reset)')
        return []
    raw = sorted((x['t'] / 1000, x['u']['sd']) for x in json.load(open(path, encoding='utf-8'))['samples'] if 'sd' in x['u'])
    if not raw:
        return []
    reset = lambda t: anchor + ((t - anchor) // WEEK + 1) * WEEK
    # Semana sem leitura no último dia ficaria pela metade: melhor sem % do que com % errada.
    final = {}
    for t, _ in raw:
        final[reset(t)] = t
    raw = [(t, p) for t, p in raw if reset(t) > raw[-1][0] or reset(t) - final[reset(t)] < 86400]
    out, before = [], None
    for t, p in raw:
        start = reset(t) - WEEK
        t0, p0 = before if before and before[0] >= start else (start, 0)
        cuts, d = [], day(t0)
        while d < day(t):
            d += dt.timedelta(1)
            cuts.append(dt.datetime.combine(d, dt.time()).timestamp() - 1)
        spent = lambda a, b: sum(r['c'] for r in recs if a < r['t'] / 1000 <= b)
        total = spent(t0, t)
        for c in cuts:
            if total and p > p0:
                out.append((c, p0 + (p - p0) * spent(t0, c) / total))
        out.append((t, p))
        before = (t, max(p, p0))
    return [{'t': int(t * 1000), 'ms': 0, 's': '', 'a': 'reading', 'm': '', 'i': 0, 'o': 0, 'w': 0, 'r': 0, 'c': 0, 'p7': round(p, 2), 'r7': iso(reset(t)), 'h': 1}
            for t, p in out if t >= since]

def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    sys.stdout.reconfigure(errors='replace')
    since = dt.datetime.fromisoformat(sys.argv[1]).timestamp()
    replies, times, names, folders, running = load(since)
    (spans, anchor), groups, unknown = measured(), {}, collections.Counter()
    for x in replies.values():
        if (x['s'], x['turn']) in running or any(start <= x['t'] <= end for start, end in spans.get(x['s'], ())):
            continue
        c = cost(x['m'], x['u'])
        if c is None:
            unknown[x['m']] += 1
            c = 0
        u, k = x['u'], (x['s'], x['turn'], day(x['t']), x['side'], x['m'])
        g = groups.setdefault(k, {'t': 0, 'i': 0, 'o': 0, 'w': 0, 'r': 0, 'c': 0, 'x': 0})
        size = u['input_tokens'] + (u.get('cache_creation_input_tokens') or 0) + (u.get('cache_read_input_tokens') or 0)
        if x['t'] >= g['t']:
            g['t'], g['x'] = x['t'], size
        g['i'] += u['input_tokens']; g['o'] += u['output_tokens']; g['c'] += c
        g['w'] += u.get('cache_creation_input_tokens') or 0
        g['r'] += u.get('cache_read_input_tokens') or 0
    recs, seen = [], set()
    # O modelo que mais escreveu leva o tempo da resposta; os outros entram só com tokens.
    for (s, turn, d, side, m), g in sorted(groups.items(), key=lambda kv: -kv[1]['o']):
        main_one = not side and (s, turn, d) not in seen
        if main_one:
            seen.add((s, turn, d))
        spans = times.get((s, turn, d), {}).values() if main_one else ()
        r = {'t': int(g['t'] * 1000), 'ms': int(sum(b - a for a, b in spans) * 1000), 's': s, 'm': m, 'i': g['i'], 'o': g['o'], 'w': g['w'], 'r': g['r'], 'c': round(g['c'], 6), 'h': 1}
        if main_one:
            r['x'] = g['x']
        else:
            r['a'] = 'import'
        if folders.get(s):
            r['d'] = folders[s]
        if names.get(s):
            r['n'] = names[s]
        recs.append(r)
    recs += readings(recs, since, anchor)
    files = collections.defaultdict(list)
    for r in sorted(recs, key=lambda r: r['t']):
        files[dt.datetime.fromtimestamp(r['t'] / 1000).strftime('%Y-%m')].append(json.dumps(r, ensure_ascii=False, separators=(',', ':')))
    os.makedirs(OUT, exist_ok=True)
    for month, lines in files.items():
        tmp = f'{OUT}/{month}.import.tmp'
        with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
            f.write('\n'.join(lines) + '\n')
        os.replace(tmp, f'{OUT}/{month}.import.jsonl')
    print(len(recs), 'registros; modelos sem preço:', dict(unknown))

main()
