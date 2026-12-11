"""Build web/data/events.json from analysis/events/*.csv, signals/ and map/ (read only).

Run from analysis/:  .venv/bin/python web/tools/build_events.py
Times stay in footage seconds (same clock as the CSVs and the report). tracks.json starts at
`tracks_time_offset_s`, so replay time = tracks.json time + offset.
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd

A = Path(__file__).resolve().parents[2]  # analysis/
W = A / 'web'
OUT = W / 'data' / 'events.json'

OFFSET = float(pd.read_parquet(A / 'tracks/tracks.parquet', columns=['t']).t.min())
r1 = lambda v: None if pd.isna(v) else round(float(v), 2)
s = lambda v: None if pd.isna(v) or v in ('', '?') else str(v)

tracks = {t['id']: t for t in json.load(open(W / 'data/tracks.json'))['tracks']}


def pos(tid, t):
    """ENU position of track tid at footage time t (None if outside the track)."""
    tr = tracks.get(int(tid))
    if not tr:
        return None
    i = (t - OFFSET - tr['t0']) / 0.2
    if i < 0 or i > len(tr['x']) - 1:
        return None
    i = int(round(i))
    return [tr['x'][i] / 10, tr['y'][i] / 10]


ev = A / 'events'

# solid-line crossings (legal flag uses the 0.5 m tolerance around the dashed stretch)
sc = pd.read_csv(ev / 'solid_crossings.csv')
solid = []
for r in sc.itertuples():
    p = pos(r.tid, r.t)
    solid.append(dict(tid=int(r.tid), t=r1(r.t), s=r1(r.s), dir=r.dir, legal=bool(r.legal), o=s(r.o), d=s(r.d),
                      speed=r1(r.speed), x=p and p[0], y=p and p[1]))
passes = pd.read_csv(ev / 'solid_passes.csv')

# busway boxes and metrobus passages (two detections of one passage within 5 s are one passage)
bb = pd.read_csv(ev / 'box_blocks.csv')
blocks = [dict(box=r.box, tid=int(r.tid), t0=r1(r.t0), t1=r1(r.t1), dur=r1(r.dur), o=s(r.o), d=s(r.d), cls=int(r.cls))
          for r in bb.itertuples()]
bp = pd.read_csv(ev / 'bus_passes.csv').sort_values('t_isl0')
bus = []
for r in bp.itertuples():
    if bus and bus[-1]['dir'] == r.dir and r.t_isl0 - bus[-1]['t_isl0'] < 5:
        bus[-1]['tids'].append(int(r.tid))
        bus[-1]['t1'] = max(bus[-1]['t1'], r1(r.t1))
        continue
    bus.append(dict(dir=r.dir, tids=[int(r.tid)], t_isl0=r1(r.t_isl0), t_isl1=r1(r.t_isl1), t0=r1(r.t0), t1=r1(r.t1),
                    stopped_s=r1(r.stopped_s)))

# vehicles standing in ring lanes / pedestrians on crossings, 1 s bins (max within the second)
rs = pd.read_csv(ev / 'ring_stopped.csv', index_col=0)
sec = np.floor(rs.t).astype(int)
g = rs.drop(columns='t').groupby(sec).max()
ring = dict(t0=int(g.index[0]), dt=1, series={c: g[c].astype(int).tolist() for c in g.columns})
eps = pd.read_csv(ev / 'ring_queue_episodes.csv')
episodes = [dict(lane=r.lane, xing=r.xing, t0=r1(r.t0), dur=r1(r.dur), max_standing=int(r.max_standing),
                 ped_share=r1(r.ped_share), max_on_boxW=int(r.max_on_boxW), max_on_boxE=int(r.max_on_boxE))
            for r in eps.itertuples()]

# origin-destination (vehicles only; pedestrians are not in od.csv)
od = pd.read_csv(ev / 'od.csv')
minutes = (rs.t.max() - rs.t.min()) / 60
veh = od[od.cls >= 2]
pairs = veh.dropna(subset=['o', 'd']).groupby(['o', 'd']).size()
odj = dict(minutes=round(minutes, 2), n_tracks=int(len(veh)),
           pairs=[dict(o=o, d=d, n=int(n), per_hour=round(n * 60 / minutes)) for (o, d), n in pairs.items()],
           arms={a: dict(in_n=int((veh.o == a).sum()), out_n=int((veh.d == a).sum()),
                         in_h=round((veh.o == a).sum() * 60 / minutes), out_h=round((veh.d == a).sum() * 60 / minutes))
                 for a in ['NW', 'SE', 'BRIDGE']},
           incomplete=int(veh[['o', 'd']].isna().any(axis=1).sum()),
           by_class={str(k): int(v) for k, v in veh.cls.value_counts().items()})

pc = pd.read_csv(ev / 'ped_crossings.csv')
peds = [dict(crossing=r.crossing, n=int(r.pedestrians), per_hour=int(r.per_hour), median_time_s=r1(r.median_time_s))
        for r in pc.itertuples()]

# signals: heads + driver's-view cone counts + median OD paths
H = json.load(open(A / 'signals/heads.json'))
heads = [dict(id=h['id'], status=h['status'], type=h['type'], x=h['head_plan_enu'][0], y=h['head_plan_enu'][1],
              controls=h['controls'], faces=h.get('faces_deg'), confidence=h.get('confidence'), note=h.get('note'))
         for h in H['heads'] if h['status'] != 'unconfirmed']
cc = pd.read_csv(A / 'signals/cone_counts.csv').fillna('')
cone = {}
for r in cc.itertuples():
    cone.setdefault(r.od, []).append(dict(s=r1(r.s_m), x=r.x, y=r.y, hdg=int(r.heading_deg), n=int(r.n_total),
                                          apply=int(r.n_apply), facing=int(r.n_facing_driver),
                                          ids_apply=r.apply.split(), ids_other=r.other.split(),
                                          ids_facing=r.facing.split()))
pa = pd.read_csv(A / 'signals/paths.csv')
paths = {k: dict(n=int(g.n_tracks.iloc[0]), xy=g[['x', 'y']].round(2).values.tolist()) for k, g in pa.groupby('od')}

z = json.load(open(W / 'data/zones.json'))
storage = {k: {kk: v[kk] for kk in v if kk != 'method'} for k, v in z['queue_storage'].items()}

out = dict(
    _about='Generated by web/tools/build_events.py from analysis/events, signals, map. Times in footage seconds.',
    tracks_time_offset_s=OFFSET, t_start=OFFSET, t_end=round(float(rs.t.max()), 2),
    solid=dict(crossings=solid, vehicles_along=int(len(passes)), dashed_s=[3.25, 8.15]),
    boxes=dict(blocks=blocks, bus=bus),
    ring=dict(**ring, episodes=episodes),
    od=odj, od_paths=paths, peds=peds,
    signals=dict(heads=heads, cone=cone),
    storage=storage,
)
json.dump(out, open(OUT, 'w'), ensure_ascii=False, separators=(',', ':'))

# self-check
assert len(solid) == len(sc) and sum(c['x'] is not None for c in solid) > 0.95 * len(solid)
assert len(bus) == 6, len(bus)
assert all(len(v) == len(g) for v in ring['series'].values())
assert sum(p['n'] for p in odj['pairs']) + odj['incomplete'] == odj['n_tracks']
print(OUT, f'{OUT.stat().st_size / 1e3:.0f} kB', 'offset', OFFSET, 'bus passages', len(bus))
