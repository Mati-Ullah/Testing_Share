"""RinkVision segment tracker and camera model. Internal 60 Hz clock sampled at 6 ticks."""
from itertools import combinations
import cv2, numpy as np, pandas as pd
from pathlib import Path
from sklearn.cluster import KMeans
cv=cv2
cv.setNumThreads(2)
W,H,scale,FPS,SC=640,360,3,60,1
STRIDE      = 6        # detect every sixth frame. 1 = every frame
BATCH       = 8        # frames per detector call
TRIM_FRAMES = 3        # frames cut off both ends of each shot

IMGSZ, PL_CONF_LOW = 1280, 0.10
CLASSES = ["player", "goaltender", "referee"]

# --- small tracker (follows boxes between frames, camera pan removed) ---
MISS_S   = 0.5         # a track coasts this long (moving at its last speed) before it is closed; longer gaps are bridged by joining below
POS_T    = 0.8         # allowed move between detected frames, in player heights, after removing the pan
APP_T    = 0.60        # allowed colour difference between detected frames
SIZE_T   = 0.60        # allowed size change (log ratio)
SHIFT_R  = 2.0         # biggest pan per step considered when estimating camera motion, in player heights

# --- teams: weighted average colour difference over ALL boxes of a track ---
Q_MIN      = 0.30      # only used to pick clear boxes when learning the two jersey colours
DIFF_MIN   = 0.03      # average (simA - simB) must be at least this far from 0 to name a team
AGREE_MIN  = 0.55      # share of the box weight that must lean the same way
MIN_BOXES  = 3         # fewer boxes than this stays '?'
JERSEY_MIN = 0.50      # similar to neither team colour -> not a jersey (marked X, a likely false detection)
DUP_IOU    = 0.70      # boxes in one frame overlapping more than this are one person (the more confident stays)

# --- joining pieces (same idea as before) ---
MAX_GAP_S, MAX_POS_H, MAX_APP, MAX_SIZE = 8.0, 2.5, 0.45, 0.50
LINK_MAX_COST, LINK_ROUNDS = 1.8, 3
MIN_TRACK_S = 0.5      # pieces shorter than this are dropped as noise

# --- slots ---
SKATER_SLOTS = 5       # per team (the goalie has its own slot, AG / BG)


# --- puck ---
PUCK_MIN    = 0.25     # weakest puck box ever considered
PUCK_STRONG = 0.50     # at or above this a puck box is always kept
SUPPORT_S   = 0.4      # a weak box must be within this time of a kept box ...
SUPPORT_V   = 50.0     # ... and within this many pixels per detected frame (at 1920 wide)
SUPPORT_ROUNDS = 4     # support can spread along a chain of weak boxes this many steps
GOAL_MIN    = 0.40     # net boxes above this confidence block weak puck boxes inside them
GOAL_NEAR   = 3        # net boxes from this many detected frames either side count too
TOPK       = 3         # best puck candidates per frame
NODE_PEN   = 0.20      # a candidate must beat this to be worth following
MAXV       = 160.0     # fastest puck move per detected frame, pixels at 1920 wide
LAMBDA     = 0.40      # penalty for fast moves
LINK_S     = 2.0       # longest gap the track may jump over
INTERP_S   = 0.5       # gaps up to this are filled in a straight line

# --- possession ---
POSS_R     = 0.70      # puck within this many player heights of a player's feet = that team has it
MISS_HOLD_S = 0.5      # puck unseen this long between two same states keeps that state
MIN_RUN_S  = 0.20      # states shorter than this are absorbed by their neighbours
SUPPORT_V*=STRIDE/2; MAXV*=STRIDE/2

MISS_MAX=round(MISS_S*FPS/STRIDE)
def det_path(s):return cache/f'{s}.npz'
def torso_feature(fr, x1, y1, x2, y2):
    """Colour histogram of the upper body (Lab), plus its average brightness."""
    H_, W_ = fr.shape[:2]
    w, h = x2 - x1, y2 - y1
    c = fr[max(int(y1 + .15 * h), 0):min(int(y1 + .60 * h), H_), max(int(x1 + .15 * w), 0):min(int(x2 - .15 * w), W_)]
    if c.shape[0] < 3 or c.shape[1] < 3:
        return np.zeros(384, np.float32), np.nan
    lab = cv2.cvtColor(c, cv2.COLOR_BGR2LAB)
    lab[..., 1:] = np.clip(lab[..., 1:], 64, 191)          # very saturated colours go to the edge bins instead of vanishing
    hist = cv2.calcHist([lab], [0, 1, 2], None, [6, 8, 8], [0, 256, 64, 192, 64, 192]).flatten()
    hist = np.sqrt(hist / max(hist.sum(), 1))
    return (hist / max(np.linalg.norm(hist), 1e-9)).astype(np.float32), float(lab[..., 0].mean())

TIMES = dict(wait=0.0, detect=0.0, feat=0.0, frames=0)

from scipy.optimize import linear_sum_assignment

def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)

def add_quality(df):
    ov = np.zeros(len(df))
    for f, idx in df.groupby("frame").indices.items():
        if len(idx) < 2:
            continue
        b = df.iloc[idx][["x1", "y1", "x2", "y2"]].values
        iw = np.clip(np.minimum(b[:, None, 2], b[None, :, 2]) - np.maximum(b[:, None, 0], b[None, :, 0]), 0, None)
        ih = np.clip(np.minimum(b[:, None, 3], b[None, :, 3]) - np.maximum(b[:, None, 1], b[None, :, 1]), 0, None)
        a = np.maximum((b[:, 2] - b[:, 0]) * (b[:, 3] - b[:, 1]), 1)
        fr_ = iw * ih / a[:, None]
        np.fill_diagonal(fr_, 0)
        ov[idx] = fr_.max(axis=1)
    df["overlap"] = ov
    df["quality"] = df.conf * (1 - df.overlap) * np.minimum((df.y2 - df.y1) / (150 * SC), 1)
    df.loc[df.bright.isna(), "quality"] = 0
    return df

def load_shot(s):
    z = np.load(det_path(s))
    d = pd.DataFrame(z["arr"], columns=["frame", "cls", "conf", "x1", "y1", "x2", "y2", "bright"])
    d["frame"] = d.frame.astype(int)
    d["cls"] = d.cls.astype(int).map(dict(enumerate(CLASSES)))
    d["shot"] = s
    d = d.sort_values("frame", kind="stable")
    order = d.index.values
    d = d.reset_index(drop=True)
    return add_quality(d), z["feats"][order].astype(np.float32)


GROUP = {"player": 0, "goaltender": 2, "referee": 1}

class Trk:
    __slots__ = ("rows", "w", "h", "feat", "miss", "open", "grp", "v")

def follow(d, F):
    """Links boxes between detected frames. Returns the track number of every box and the camera position per frame."""
    n = len(d)
    fx, fy, hh = ((d.x1 + d.x2) / 2).values, d.y2.values, np.maximum((d.y2 - d.y1).values, 1.0)
    grp = d.cls.map(GROUP).values
    Fu = unit(F)
    tid = np.full(n, -1, int)
    cam = {}
    C = np.zeros(2)
    tracks = []
    for f, idx in d.groupby("frame").indices.items():
        act = [t for t in tracks if t.open]
        s = np.zeros(2)
        if act and len(idx):
            TW = np.array([t.w for t in act]) + C                      # where each track should be in the old camera pose
            TH = np.array([t.h for t in act]); TG = np.array([t.grp for t in act]); TF = np.stack([t.feat for t in act])
            fresh = np.array([t.miss == 0 for t in act])
            DX = np.stack([fx[idx], fy[idx]], 1); DH = hh[idx]; DG = grp[idx]; DF = Fu[idx]
            app = (1 - TF @ DF.T) / APP_T
            size = np.abs(np.log(TH[:, None] / DH[None])) / SIZE_T
            same = TG[:, None] == DG[None]
            disp = DX[None] - TW[:, None]
            dist = np.hypot(disp[..., 0], disp[..., 1]) / np.maximum(TH[:, None], DH[None])
            cand = same & (app <= 1) & (size <= 1) & fresh[:, None] & (dist < SHIFT_R)
            if cand.any():                                             # camera motion = how the people who match move together
                sc = np.where(cand, app + dist, 1e9)
                bi = sc.argmin(axis=0)
                has = cand[bi, np.arange(len(idx))]
                if has.sum() >= 3:
                    vec = disp[bi[has], np.where(has)[0]]
                    s = np.median(vec, axis=0)
                    for _ in range(2):
                        keep = np.hypot(*(vec - s).T) / DH[has] < 0.3
                        if keep.sum() >= 3:
                            s = np.median(vec[keep], axis=0)
            C = C + s
            Dw = DX - C
            TWw = np.array([t.w + t.v * (t.miss + 1) for t in act])        # where each track should be now (it keeps moving while unseen)
            err = np.hypot(*(Dw[None] - TWw[:, None]).transpose(2, 0, 1)) / np.maximum(TH[:, None], DH[None])
            miss = np.array([t.miss for t in act])[:, None]
            c_pos = err / (POS_T * (1 + 0.3 * np.minimum(miss, 8)))
            cost = np.where(same & (c_pos <= 1) & (app <= 1) & (size <= 1), c_pos + app + size + 0.3 * miss / MISS_MAX, 1e6)
            r_, c_ = linear_sum_assignment(cost)
            used_t, used_d = set(), set()
            for r, c in zip(r_, c_):
                if cost[r, c] < 1e5:
                    t = act[r]; j = idx[c]
                    vn = (Dw[c] - t.w) / (t.miss + 1)
                    sp = np.hypot(*vn) / max(t.h, 1.0)
                    if sp > 1.0: vn = vn / sp
                    t.v = 0.6 * t.v + 0.4 * vn
                    t.rows.append(j); t.w = Dw[c]; t.h = 0.7 * t.h + 0.3 * DH[c]; t.feat = unit(0.8 * t.feat + 0.2 * DF[c]); t.miss = 0
                    used_t.add(r); used_d.add(c)
            for r, t in enumerate(act):
                if r not in used_t:
                    t.miss += 1
                    if t.miss > MISS_MAX:
                        t.open = False
            new = [c for c in range(len(idx)) if c not in used_d]
        else:
            Dw = np.stack([fx[idx], fy[idx]], 1) - C if len(idx) else np.zeros((0, 2))
            DH = hh[idx]; DF = Fu[idx]; DG = grp[idx]
            new = list(range(len(idx)))
        for c in new:
            t = Trk(); j = idx[c]
            t.rows, t.w, t.h, t.feat, t.miss, t.open, t.grp = [j], Dw[c], DH[c], DF[c], 0, True, DG[c]
            t.v = np.zeros(2)
            tracks.append(t)
        cam[f] = C.copy()
    for k, t in enumerate(tracks):
        tid[t.rows] = k
    return tid, cam
def assign_team(d, key, SIM):
    """One team per track from the quality-weighted average of (simA - simB) over ALL its boxes.
    'ref' for referees, 'x' for tracks that look like neither jersey (false detections), '?' when truly unclear."""
    pos = d.index.values
    w = d.quality.values[pos]
    diff = SIM[pos, 0] - SIM[pos, 1]
    mx = SIM[pos].max(axis=1)
    g = pd.DataFrame({"k": d[key].values, "w": w, "wd": w * diff, "wm": w * mx, "n": (w > 0).astype(int),
                      "a": w * (diff > 0), "b": w * (diff < 0)})
    s_ = g.groupby("k").sum()
    ws = s_.w.replace(0, np.nan)
    md, mm = (s_.wd / ws).fillna(0.0), (s_.wm / ws).fillna(1.0)
    agree = (np.maximum(s_.a, s_.b) / ws).fillna(0.0)
    known = (s_.n >= MIN_BOXES) & (md.abs() >= DIFF_MIN) & (agree >= AGREE_MIN)
    team = pd.Series(np.where(known, np.where(md > 0, "A", "B"), "?"), index=s_.index, dtype=object)
    team[(s_.n >= MIN_BOXES) & (mm < JERSEY_MIN)] = "x"
    global LAST_STATS
    LAST_STATS = pd.DataFrame({"boxes": s_.n, "avg_diff": md.round(3), "lean_share": agree.round(2), "avg_best_sim": mm.round(2)})
    share = (md.abs() / 0.2).clip(upper=1.0)
    cls = d.groupby(key).cls.agg(lambda x: x.mode().iat[0])
    team[cls[cls == "referee"].index] = "ref"
    share[cls[cls == "referee"].index] = 1.0
    return team, share.reindex(team.index).fillna(0.0)

def dedupe(d, F):
    """Two boxes on one person in one frame: keep the more confident one."""
    keep = np.ones(len(d), bool)
    for f, idx in d.groupby("frame").indices.items():
        if len(idx) < 2:
            continue
        b = d.iloc[idx][["x1", "y1", "x2", "y2"]].values
        c = d.conf.values[idx]
        iw = np.clip(np.minimum(b[:, None, 2], b[None, :, 2]) - np.maximum(b[:, None, 0], b[None, :, 0]), 0, None)
        ih = np.clip(np.minimum(b[:, None, 3], b[None, :, 3]) - np.maximum(b[:, None, 1], b[None, :, 1]), 0, None)
        inter = iw * ih
        ar = np.maximum((b[:, 2] - b[:, 0]) * (b[:, 3] - b[:, 1]), 1)
        iou = inter / (ar[:, None] + ar[None] - inter)
        order = np.argsort(-c)
        for ii, i in enumerate(order):
            if not keep[idx[i]]:
                continue
            for j in order[ii + 1:]:
                if keep[idx[j]] and iou[i, j] > DUP_IOU:
                    keep[idx[j]] = False
    d2 = d[keep].reset_index(drop=True)
    return add_quality(d2), F[keep]

def drop_duplicate_pieces(d, team):
    """A shorter piece that sits on top of a longer one of the same kind for most of its frames is the same person."""
    ids = list(d.id.unique())
    bx = {i: g.drop_duplicates("frame").set_index("frame")[["x1", "y1", "x2", "y2"]] for i, g in d.groupby("id")}
    size = {i: len(bx[i]) for i in ids}
    cls = d.groupby("id").cls.agg(lambda x: x.mode().iat[0])
    dead = set()
    for i in sorted(ids, key=lambda k: size[k]):                       # shortest first
        for j in ids:
            if j == i or j in dead or size[j] < size[i] or cls[i] != cls[j] or (size[j] == size[i] and j < i):
                continue
            common = bx[i].index.intersection(bx[j].index)
            if len(common) < 0.5 * size[i]:
                continue
            a, b = bx[i].loc[common].values, bx[j].loc[common].values
            iw = np.clip(np.minimum(a[:, 2], b[:, 2]) - np.maximum(a[:, 0], b[:, 0]), 0, None)
            ih = np.clip(np.minimum(a[:, 3], b[:, 3]) - np.maximum(a[:, 1], b[:, 1]), 0, None)
            inter = iw * ih
            union = (a[:, 2] - a[:, 0]) * (a[:, 3] - a[:, 1]) + (b[:, 2] - b[:, 0]) * (b[:, 3] - b[:, 1]) - inter
            if (inter / np.maximum(union, 1) > 0.5).mean() > 0.6:
                dead.add(i); break
    return d[~d.id.isin(dead)].copy(), len(dead)

def tracklets(d, team, F):
    rows = []
    for i, g in d.sort_values("frame").groupby("id"):
        wx, wy, fr = g.wx.values, g.wy.values, g.frame.values
        k = min(10, len(g) - 1)
        v = np.array([(wx[-1] - wx[-1 - k]) / max(fr[-1] - fr[-1 - k], 1),
                      (wy[-1] - wy[-1 - k]) / max(fr[-1] - fr[-1 - k], 1)]) if k >= 2 else np.zeros(2)
        top = g.index[np.argsort(-g.quality.values)[:15]]
        rows.append(dict(id=i, cls=g.cls.mode().iat[0], team=team.get(i, "?"), f0=fr[0], f1=fr[-1], x0=wx[0], y0=wy[0],
                         x1=wx[-1], y1=wy[-1], vx=v[0], vy=v[1], h=float(np.median(g.y2 - g.y1)),
                         feat=unit(F[top].mean(axis=0))))
    return pd.DataFrame(rows).set_index("id")

def pair_cost(a, b):
    gap = b.f0 - a.f1
    if gap < 1 or gap > MAX_GAP_S * FPS or a.cls != b.cls:
        return None
    if a.team in ("A", "B") and b.team in ("A", "B") and a.team != b.team:
        return None
    t = min(gap, int(0.5 * FPS))
    err = np.hypot(a.x1 + a.vx * t - b.x0, a.y1 + a.vy * t - b.y0) / max(a.h, b.h)
    c_pos = err / (MAX_POS_H * (1 + 0.5 * gap / FPS))
    c_app = (1 - float(a.feat @ b.feat)) / MAX_APP
    c_size = abs(np.log(a.h / b.h)) / MAX_SIZE
    if max(c_pos, c_app, c_size) > 1:
        return None
    return c_pos + c_app + c_size

def seat_rows(d, ids, names):
    """Seats for one team, frame by frame. Every frame gives each box of these tracks a free seat:
    1) a track keeps the seat it already has, if nobody else is in it this frame (longer tracks decide conflicts);
    2) a track without a seat takes the free seat whose last person stood closest (same place, a moment ago),
       else the lowest free seat. More boxes than seats in one frame: the shortest tracks get None (shown as 'A+').
    Returns {row index: seat or None}."""
    sub = d[d.id.isin(ids)].sort_values("frame", kind="stable")
    length = sub.groupby("id").frame.size().to_dict()
    last = {n: None for n in names}               # seat -> (frame, x, y, h)
    own = {}
    out = {}
    for f, g in sub.groupby("frame", sort=True):
        rows = sorted(g.itertuples(), key=lambda r: -length[r.id])
        taken, res, pending = set(), {}, []
        for r in rows:
            n = own.get(r.id)
            if n is not None and n not in taken:
                taken.add(n); res[r.Index] = n
            else:
                pending.append(r)
        for r in pending:
            free = [n for n in names if n not in taken]
            if not free:
                res[r.Index] = None
                continue
            x, y, h = (r.x1 + r.x2) / 2, r.y2, max(r.y2 - r.y1, 1.0)
            def score(n):
                l = last[n]
                if l is None or f - l[0] > 3 * FPS:
                    return (1, 0.0, names.index(n))
                return (0, float(np.hypot(x - l[1], y - l[2]) / h + 0.2 * (f - l[0]) / FPS), names.index(n))
            n = min(free, key=score)
            taken.add(n); res[r.Index] = n
            if r.id not in own:
                own[r.id] = n
        for r in rows:
            n = res.get(r.Index)
            if n is not None:
                last[n] = (f, (r.x1 + r.x2) / 2, r.y2, max(r.y2 - r.y1, 1.0))
        out.update(res)
    return out

def process_shot(s):
    d, F = load_shot(s)
    if len(d) == 0:
        return None
    n_raw = len(d)
    d, F = dedupe(d, F)
    SIM = F @ CENT.T
    tid, cam = follow(d, F)
    d["id"] = tid
    d["wx"] = ((d.x1 + d.x2) / 2).values - np.array([cam[f][0] for f in d.frame])
    d["wy"] = d.y2.values - np.array([cam[f][1] for f in d.frame])
    n_follow = d.id.nunique()
    team, share = assign_team(d, "id", SIM)
    for rnd in range(LINK_ROUNDS):
        tr = tracklets(d, team, F)
        ids = list(tr.index)
        if len(ids) < 2:
            break
        cost = np.full((len(ids), len(ids)), 1e6)
        for ia, a_ in enumerate(tr.itertuples()):
            for ib, b_ in enumerate(tr.itertuples()):
                if ia != ib:
                    c = pair_cost(a_, b_)
                    if c is not None:
                        cost[ia, ib] = c
        r_, c_ = linear_sum_assignment(cost)
        pairs = sorted([(cost[r, c], ids[r], ids[c]) for r, c in zip(r_, c_) if cost[r, c] <= LINK_MAX_COST])
        if not pairs:
            break
        par = {i: i for i in ids}
        def root(i):
            while par[i] != i:
                par[i] = par[par[i]]; i = par[i]
            return i
        kt = {i: (tr.at[i, "team"] if tr.at[i, "team"] in ("A", "B") else None) for i in ids}
        iv = {i: [(tr.at[i, "f0"], tr.at[i, "f1"])] for i in ids}
        merged = 0
        for _, a_, b_ in pairs:
            ra, rb = root(a_), root(b_)
            if ra == rb:
                continue
            if kt[ra] and kt[rb] and kt[ra] != kt[rb]:                  # never join A with B, even through a '?' piece
                continue
            if any(not (e1 < f0 or f1 < e0) for e0, e1 in iv[ra] for f0, f1 in iv[rb]):   # two pieces on screen together are two people
                continue
            par[rb] = ra; kt[ra] = kt[ra] or kt[rb]; iv[ra] = iv[ra] + iv[rb]; merged += 1
        if merged == 0:
            break
        d["id"] = d.id.map({i: root(i) for i in d.id.unique()})
        team, share = assign_team(d, "id", SIM)
    n_joined = d.id.nunique()
    stats = LAST_STATS.copy()
    length = d.groupby("id").frame.transform("size")
    d = d[length >= MIN_TRACK_S * FPS / STRIDE].copy()
    if d.empty:return None
    d, n_dup = drop_duplicate_pieces(d, team)
    if d.empty:return None
    team, share = team.reindex(d.id.unique()), share.reindex(d.id.unique())
    cls = d.groupby("id").cls.agg(lambda x: x.mode().iat[0])
    span = d.groupby("id").frame.agg(["min", "max", "size"])
    fset = d.groupby("id").frame.agg(lambda x: frozenset(x))
    # --- seats ---
    slot = {}
    for i in span.index:
        slot[i] = "R" if team[i] == "ref" else ("X" if team[i] == "x" else "?")
    d["player_id"] = d.id.map(slot)
    for t_ in ("A", "B"):
        sk_ids = [i for i in span.index if team[i] == t_ and cls[i] == "player"]
        gl_ids = [i for i in span.index if team[i] == t_ and cls[i] == "goaltender"]
        for ids_, names_ in ((sk_ids, [f"{t_}{k}" for k in range(1, SKATER_SLOTS + 1)]), (gl_ids, [f"{t_}G"])):
            if not ids_:
                continue
            res = seat_rows(d, ids_, names_)
            for idx, nm in res.items():
                d.loc[idx, "player_id"] = nm if nm is not None else f"{t_}+"
    d["team"] = d.id.map(team)
    d["team_conf"] = d.id.map(share).round(2)
    d["id_conf"] = d.id.map((span["max"] - span["min"] + STRIDE).div(FPS).div(3.0).clip(upper=1.0)).round(2)
    d["cls"] = d.id.map(cls)
    d["foot_x"], d["foot_y"], d["box_h"] = ((d.x1 + d.x2) / 2).round(1), d.y2.round(1), (d.y2 - d.y1).round(1)
    d["game_s"] = (d.frame / FPS).round(3)
    info = dict(shot=s, boxes_dropped_dup=n_raw - len(F), tracks_followed=n_follow, after_joining=n_joined, dup_pieces=n_dup, kept=int(d.id.nunique()),
                extra=int(d.player_id.str.endswith("+").sum()), unknown=int(d[d.player_id == "?"].id.nunique()),
                false_det=int(d[d.player_id == "X"].id.nunique()))
    unk_ids = [i for i in span.index if team[i] in ("?", "x")]
    unk = stats.loc[stats.index.intersection(unk_ids)].copy()
    unk["shot"] = s; unk["team"] = team.reindex(unk.index)
    unk["from_s"] = (span["min"].reindex(unk.index) / FPS).round(1); unk["to_s"] = (span["max"].reindex(unk.index) / FPS).round(1)
    cols = ["frame", "game_s", "shot", "player_id", "cls", "team", "id_conf", "team_conf", "foot_x", "foot_y", "box_h", "x1", "y1", "x2", "y2"]
    return d[cols].round({"x1": 1, "y1": 1, "x2": 1, "y2": 1}), info, unk


LINK_N = int(round(LINK_S * FPS))
INTERP_N = int(round(INTERP_S * FPS))
MAXV_PX = MAXV * SC
SUPPORT_N = int(round(SUPPORT_S * FPS))

def goal_boxes(arr):
    g = arr[(arr[:, 1] == 1) & (arr[:, 2] >= GOAL_MIN)] if len(arr) else arr
    d = {}
    for r in g:
        d.setdefault(int(r[0]), []).append(r[3:7])
    return d

def in_net(f, x, y, gb):
    m = 10 * SC
    for k in range(-GOAL_NEAR, GOAL_NEAR + 1):
        for b in gb.get(f + k * STRIDE, ()):
            if b[0] - m <= x <= b[2] + m and b[1] - m <= y <= b[3] + m:
                return True
    return False

def filter_candidates(arr):
    """Strong puck boxes (PUCK_STRONG and up) are kept. Weak ones (PUCK_MIN to PUCK_STRONG) are kept only
    if they are not inside a net box and sit close, in time and space, to a kept puck box."""
    p = arr[arr[:, 1] == 0] if len(arr) else arr
    p = p[p[:, 2] >= PUCK_MIN] if len(p) else p
    if len(p) == 0:
        return p
    p = p[np.argsort(p[:, 0], kind="stable")]
    fr, c = p[:, 0], p[:, 2]
    x, y = (p[:, 3] + p[:, 5]) / 2, (p[:, 4] + p[:, 6]) / 2
    gb = goal_boxes(arr)
    acc = c >= PUCK_STRONG
    for i in np.flatnonzero(~acc):
        if in_net(int(fr[i]), x[i], y[i], gb):
            c[i] = -1                                       # dropped for good
    for _ in range(SUPPORT_ROUNDS):
        a_idx = np.flatnonzero(acc)
        if len(a_idx) == 0:
            break
        grew = False
        for i in np.flatnonzero(~acc & (c >= 0)):
            lo, hi = np.searchsorted(fr[a_idx], [fr[i] - SUPPORT_N, fr[i] + SUPPORT_N + 1])
            j = a_idx[lo:hi]
            j = j[fr[j] != fr[i]]
            if len(j) == 0:
                continue
            dt = np.abs(fr[j] - fr[i]) / STRIDE
            d = np.hypot(x[j] - x[i], y[j] - y[i])
            if np.any(d <= np.minimum(SUPPORT_V * SC * dt, 300 * SC)):
                acc[i] = True; grew = True
        if not grew:
            break
    return p[acc]

def pick_puck(arr):
    """Best believable chain of puck candidates in one shot. Returns arrays frame, x, y, conf."""
    p = filter_candidates(arr)
    if len(p) == 0:
        return np.zeros((0, 4))
    p = p[np.lexsort((-p[:, 2], p[:, 0]))]
    keep, last, cnt = [], None, 0
    for i, f in enumerate(p[:, 0]):
        if f != last:
            last, cnt = f, 0
        if cnt < TOPK:
            keep.append(i)
        cnt += 1
    p = p[keep]
    fr, c = p[:, 0], p[:, 2]
    x, y = (p[:, 3] + p[:, 5]) / 2, (p[:, 4] + p[:, 6]) / 2
    n = len(p)
    w = c - NODE_PEN
    best, prev, lo = w.copy(), -np.ones(n, int), 0
    for i in range(n):
        while fr[i] - fr[lo] > LINK_N:
            lo += 1
        j = np.arange(lo, i)
        j = j[fr[j] < fr[i]]
        if len(j) == 0:
            continue
        dt = (fr[i] - fr[j]) / STRIDE
        v = np.hypot(x[i] - x[j], y[i] - y[j]) / dt
        cand = best[j] - LAMBDA * v / MAXV_PX - 0.1 * (fr[i] - fr[j]) / LINK_N
        cand[v > MAXV_PX] = -1e9
        k = int(cand.argmax())
        if cand[k] > 0:
            best[i], prev[i] = w[i] + cand[k], j[k]
    i, chain = int(best.argmax()), []
    while i >= 0:
        chain.append(i); i = prev[i]
    chain = chain[::-1]
    return np.c_[fr[chain], x[chain], y[chain], c[chain]]

def build_track(s,arr):

    ch = pick_puck(arr)
    f0, f1 = int(by_shot.f0[s]), int(by_shot.f1[s])
    grid = np.arange(f0, f1 + 1, STRIDE)
    rows = {}
    for f, x, y, c in ch:
        rows[int(f)] = (x, y, c, "det")
    for a, b in zip(ch[:-1], ch[1:]):
        gap = b[0] - a[0]
        if STRIDE < gap <= INTERP_N:
            for f in range(int(a[0]) + STRIDE, int(b[0]), STRIDE):
                t = (f - a[0]) / gap
                rows[f] = (a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2]), 0.0, "interp")
    out = pd.DataFrame([(s, f, *rows[f]) for f in grid if f in rows], columns=["shot", "frame", "x", "y", "conf", "src"])
    return out, len(grid)


LOOSE, TA, TB, UNK = 0, 1, 2, 3
NAMES = {LOOSE: "loose", TA: "A", TB: "B", UNK: "unknown"}
MISS_HOLD = max(int(round(MISS_HOLD_S * FPS / STRIDE)), 1)
MIN_RUN = max(int(round(MIN_RUN_S * FPS / STRIDE)), 1)

def runs_of(a):
    i = np.flatnonzero(np.r_[True, a[1:] != a[:-1], True])
    return [(int(i[k]), int(i[k + 1]), int(a[i[k]])) for k in range(len(i) - 1)]

def smooth_states(st):
    st = st.copy()
    # short unknown gaps between the same state keep that state
    for a, b, v in runs_of(st):
        if v == UNK and b - a <= MISS_HOLD and a > 0 and b < len(st) and st[a - 1] == st[b] and st[b] != UNK:
            st[a:b] = st[b]
    # short runs of the other states are absorbed by the longer neighbour
    for _ in range(50):
        rs = runs_of(st)
        bad = [k for k, (a, b, v) in enumerate(rs) if v != UNK and b - a < MIN_RUN and len(rs) > 1]
        if not bad:
            break
        k = bad[0]; a, b, v = rs[k]
        left = rs[k - 1] if k > 0 and rs[k - 1][2] != UNK else None
        right = rs[k + 1] if k + 1 < len(rs) and rs[k + 1][2] != UNK else None
        if left is None and right is None:
            break
        pick = right if left is None else left if right is None else (left if left[1] - left[0] >= right[1] - right[0] else right)
        st[a:b] = pick[2]
    return st


def estimate(s,table,puck):
    done=[s]
    tab = table[table.team.isin(["A", "B"])]
    tab_by_shot = {int(s): g for s, g in tab.groupby("shot")}
    frame_rows, summ = [], []
    for s in done:
        f0, f1 = int(by_shot.f0[s]), int(by_shot.f1[s])
        grid = np.arange(f0, f1 + 1, STRIDE)
        pk = puck[puck.shot == s].set_index("frame")
        st = np.full(len(grid), UNK, int)
        dA = np.full(len(grid), np.nan); dB = np.full(len(grid), np.nan)
        g = tab_by_shot.get(s)
        if g is not None and len(pk):
            m = g.merge(pk[["x", "y"]], left_on="frame", right_index=True)
            m["d"] = np.hypot(m.x - m.foot_x, m.y - m.foot_y) / m.box_h.clip(lower=1)
            dd = m.groupby(["frame", "team"]).d.min().unstack().reindex(grid)
            dA = dd["A"].values if "A" in dd else dA
            dB = dd["B"].values if "B" in dd else dB
        seen = np.isin(grid, pk.index.values)
        inA, inB = np.nan_to_num(dA, nan=9) <= POSS_R, np.nan_to_num(dB, nan=9) <= POSS_R
        st[seen] = LOOSE
        st[inA & ~inB] = TA; st[inB & ~inA] = TB
        both = inA & inB
        st[both] = np.where(dA[both] <= dB[both], TA, TB)
        st = smooth_states(st)
        frame_rows.append(pd.DataFrame(dict(shot=s, frame=grid, game_s=(grid / FPS).round(2), state=[NAMES[v] for v in st],
                                            puck_x=pk.x.reindex(grid).round(1).values, puck_y=pk.y.reindex(grid).round(1).values,
                                            dist_A=np.round(dA, 2), dist_B=np.round(dB, 2))))
        sec = STRIDE / FPS
        cnt = {v: int((st == v).sum()) for v in NAMES}
        spells = {TA: sum(1 for a, b, v in runs_of(st) if v == TA), TB: sum(1 for a, b, v in runs_of(st) if v == TB)}
        summ.append(dict(shot=s, dur_s=round(len(grid) * sec, 1), A_s=round(cnt[TA] * sec, 1), B_s=round(cnt[TB] * sec, 1),
                         loose_s=round(cnt[LOOSE] * sec, 1), unknown_s=round(cnt[UNK] * sec, 1),
                         A_spells=spells[TA], B_spells=spells[TB]))
    poss = pd.concat(frame_rows).reset_index(drop=True)
    return poss

MIN_SPELL_S = 0.30     # a team state shorter than this is ignored
BRIDGE_S    = 1.50     # same team, gap shorter than this (loose or puck unseen) = still the same possession
TURN_GAP_S  = 2.00     # other team takes the puck within this long after the first team lost it = turnover

SEC = STRIDE / FPS
def team_spells(states):
    """Merged possessions of one shot: list of (team, start_i, end_i) with end exclusive."""
    st = np.asarray(states)
    cut = np.r_[0, np.flatnonzero(st[1:] != st[:-1]) + 1, len(st)]
    sp = [[st[a], a, b] for a, b in zip(cut[:-1], cut[1:]) if st[a] in ("A", "B")]
    sp = [s for s in sp if (s[2] - s[1]) * SEC >= MIN_SPELL_S]
    out = []
    for t, a, b in sp:
        if out and out[-1][0] == t and (a - out[-1][2]) * SEC <= BRIDGE_S:
            out[-1][2] = b
        else:
            out.append([t, a, b])
    return out


import re, pytesseract
from collections import Counter

SCORE_SHOTS   = None          # how many shots to read now (None = all shots in the team table)
SAMPLES       = 5          # frames read per shot, spread over the shot

# boxes inside the score bug, in pixels at 1920 x 1080
REG = dict(score_A=(285, 78, 325, 120), score_B=(408, 78, 450, 120), clock=(462, 80, 545, 112),
           shots_A=(250, 126, 280, 152), shots_B=(385, 126, 412, 152), period=(480, 126, 530, 152),
           name_A=(212, 82, 278, 116), name_B=(344, 82, 402, 116))

def _crop5(img, box):
    x1, y1, x2, y2 = [int(v * SC) for v in box]
    return cv2.cvtColor(cv2.resize(img[y1:y2, x1:x2], None, fx=5, fy=5, interpolation=cv2.INTER_CUBIC), cv2.COLOR_BGR2GRAY)
def _pad(b):
    return cv2.copyMakeBorder(b, 20, 20, 20, 20, cv2.BORDER_CONSTANT, value=255)
def _scoring(b, wl, psm):
    return pytesseract.image_to_string(b, config=f"--psm {psm} -c tessedit_char_whitelist={wl}").strip()

def read_field(img, key, wl, pattern):
    g = _crop5(img, REG[key])
    tries = []
    if key.startswith("score"):                                    # white digits on a coloured box
        tries += [(_pad(255 - cv2.threshold(g, th, 255, cv2.THRESH_BINARY)[1]), p) for th in (150, 190, 210) for p in (7, 10)]
    otsu = cv2.threshold(g, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)[1]
    tries += [(_pad(otsu), p) for p in (7, 8)] + [(_pad(255 - otsu), p) for p in (7, 8)]
    for b, p in tries:
        t = _scoring(b, wl, p)
        if re.fullmatch(pattern, t):
            return t
    return ""

def read_bug(img):
    return dict(score_A=read_field(img, "score_A", "0123456789", r"\d"), score_B=read_field(img, "score_B", "0123456789", r"\d"),
                clock=read_field(img, "clock", "0123456789:", r"\d{1,2}:\d\d"),
                shots_A=read_field(img, "shots_A", "0123456789", r"\d{1,2}"), shots_B=read_field(img, "shots_B", "0123456789", r"\d{1,2}"),
                period=read_field(img, "period", "123STNDRHOT", r"(1ST|2ND|3RD|OT)"),
                name_A=read_field(img, "name_A", "ABCDEFGHIJKLMNOPQRSTUVWXYZ", r"[A-Z]{3}"), name_B=read_field(img, "name_B", "ABCDEFGHIJKLMNOPQRSTUVWXYZ", r"[A-Z]{3}"))

def project(M,pts):
    p=np.array(pts,float).reshape(-1,2)
    q=np.c_[p,np.ones(len(p))]@M.T
    with np.errstate(divide='ignore',invalid='ignore'): return q[:,:2]/q[:,2:]
def inside(x,y):
    return np.isfinite([x,y]).all() and np.hypot(max(abs(x-100)-72,0),max(abs(y-42.5)-14.5,0))<=28
theta=np.linspace(0,2*np.pi,90)
circles=[np.c_[x+15*np.cos(theta),y+15*np.sin(theta)] for x,y in [(31,20.5),(31,64.5),(169,20.5),(169,64.5),(100,42.5)]]
def dots(im):
    b,g,r=cv.split(im.astype('float32'))
    redmap=r-g
    mask=((redmap>14)&(r-b>6)&(g>86)&(r>134)).astype('uint8')
    mask[:67]=0
    pts=[]
    for c in cv.findContours(mask,cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE)[0]:
        x,y,w,h=cv.boundingRect(c)
        if 8<=w<=39 and 3<=h<=18 and 1.35<w/h<5.8 and cv.contourArea(c)>.39*w*h and x>0 and x+w<W:
            if g[max(0,y-7):y+h+7,max(0,x-5):x+w+5].mean()>150:
                pts.append((x+w/2,y+h/2))
    return pts
from scipy.optimize import least_squares
def camera(p):
    yaw,tilt,f,D,h=p
    u,v=np.cos(yaw),np.sin(yaw)
    c,s=np.cos(tilt),np.sin(tilt)
    a=np.array([[u,v,0],[-s*v,s*u,h*c],[c*v,-c*u,h*s]])
    return np.array([[f,0,320],[0,f,180],[0,0,1]])@a@np.array([[1,0,-100],[0,1,-42.5-D],[0,0,1]])
def candidates(im):
    pts=dots(im)
    b,g,r=cv.split(im.astype('float32'))
    ink=cv.GaussianBlur(np.clip((r-g-3)/9,0,1)*(g>90),(5,5),1.1)
    blueink=cv.GaussianBlur(np.clip((b-r-4)/17,0,1),(9,9),2)
    for (x,y),(u,v) in combinations(sorted(pts,key=lambda a:a[1]),2):
        if not (120<y<220 and 215<v<355 and 66<v-y<200 and abs(u-x)<2.6*(v-y)):continue
        end=169 if u>x else 31
        X=end if abs(u-x)>.94*(v-y) else (120 if u>x else 80)
        # Fit a tripod pan, tilt and focal length, regularized by plausible camera location.
        if X!=end:continue
        world=[[X,20.5],[X,64.5]]
        def cost(p):
            return np.r_[(project(camera(p),world)-[[x,y],[u,v]]).ravel(),(p[3]-112)/5,(p[4]-38)/2]
        q=least_squares(cost,[np.arctan((X-100)/112)+(320-x)/1200,.31,1100,112,38],bounds=([-1.1,.1,550,85,25],[1.1,.62,2500,150,60]),max_nfev=25)
        if q.cost>35:continue
        C=camera(q.x)
        def support(c):
            a=project(C,c).round().astype(int)
            i,j=a.T
            ok=(i>=0)&(i<640)&(j>65)&(j<360)
            if sum(ok)<22:return 0
            return float(ink[j[ok],i[ok]].mean())
        scores=[support(c) for c in (circles[:2] if X==31 else circles[2:4])]
        yield np.mean(scores),np.linalg.inv(C),scores,q.x
    pairs=[(a,b) for a,b in combinations(sorted(pts),2) if abs(a[1]-b[1])<27 and 225<b[0]-a[0]<610]
    for a,b in pairs:
        for c,d in pairs:
            if not(65<c[1]-a[1]<220 and 1.19<(d[0]-c[0])/(b[0]-a[0])<1.7):continue
            C=cv.getPerspectiveTransform(np.float32([[80,20.5],[120,20.5],[80,64.5],[120,64.5]]),np.float32([a,b,c,d]))
            checks=[]
            for x,pig in [(75,blueink),(100,ink),(125,blueink)]:
                i,j=project(C,[[x,y] for y in range(3,80)]).round().astype(int).T
                ok=(i>=0)&(i<640)&(j>65)&(j<360)
                checks.append(pig[j[ok],i[ok]].mean() if ok.sum()>12 else 0)
            if checks[1]>.25 and max(checks[0],checks[2])>.3:yield np.mean(checks),np.linalg.inv(C),checks,[]

sift=cv.SIFT_create(650,contrastThreshold=.015)
from functools import lru_cache
@lru_cache(100)
def feats(f):return sift.detectAndCompute(gray[f],masks[f])
def matches(f,g,mode):
    if mode=='SIFT':
        a,x=feats(f);b,y=feats(g)
        if x is None or y is None or len(y)<2:return [],[]
        pairs=[m for m,n in cv.BFMatcher().knnMatch(x,y,k=2) if m.distance<.72*n.distance]
        return [a[m.queryIdx].pt for m in pairs],[b[m.trainIdx].pt for m in pairs]
    p=cv.goodFeaturesToTrack(gray[f],300,.003,6,mask=masks[f])
    if p is None:return [],[]
    q,s,e=cv.calcOpticalFlowPyrLK(gray[f],gray[g],p,None,winSize=(25,25),maxLevel=3)
    back,t,_=cv.calcOpticalFlowPyrLK(gray[g],gray[f],q,None,winSize=(25,25),maxLevel=3)
    x,y=q.reshape(-1,2).astype(int).T
    ok=(s*t).ravel().astype(bool)&(np.linalg.norm((back-p).reshape(-1,2),axis=1)<1.5)&(e.ravel()<24)&(x>=0)&(x<W)&(y>=0)&(y<H)&(masks[g][y.clip(0,H-1),x.clip(0,W-1)]>0)
    return p[ok,0],q[ok,0]
def motion(f,g,mode):
    a,b=map(np.float32,matches(f,g,mode))
    if len(a)<8:return None
    T,m=cv.findHomography(b,a,cv.RANSAC,2.5)
    if T is None or m.mean()<.48 or m.sum()<8:return None
    z=m.ravel()>0
    if cv.contourArea(cv.convexHull(b[z]))<3500:return None
    points=np.array([[120,110],[520,110],[520,290],[120,290]])
    delta=project(T,points)-points
    if not np.isfinite(delta).all() or np.max(abs(delta))>165 or np.ptp(delta,axis=0).max()>95:return None
    return T,a[z],b[z],mode
def sane(M):
    p=project(M,[[320,190],[352,190],[320,208]])
    a,b=p[1:]-p[0]
    return np.isfinite(p).all() and -12<p[0,0]<212 and -10<p[0,1]<95 and 1<a[0]<10 and 1<b[1]<15 and np.linalg.det([a,b])>1

def calibrate(shot):
    global gray,masks
    cv.setRNGSeed(17)
    gray={}; masks={}
    for f,im in frames.items():
        g=cv.cvtColor(im,cv.COLOR_BGR2GRAY)
        gray[f]=cv.createCLAHE(3,(8,8)).apply(g)
        mask=cv.erode((g>148).astype('uint8')*255,np.ones((11,11),np.uint8))
        mask[:58,:355]=0;mask[:55,520:]=0
        if f in groups:
            for r in groups[f].itertuples():
                cv.rectangle(mask,(int(r.x1/scale)-3,int(r.y1/scale)-2),(int(r.x2/scale)+3,int(r.y2/scale)+2),0,-1)
        masks[f]=mask
    feats.cache_clear()
    best=[]
    for f,im in frames.items():
        for s,M,parts,par in candidates(im):
            if sane(M) and (not len(par) or (s>.20 and min(parts)>.09 and par[2]<1550)):
                best.append((float(s),f,M))
    seeds={}
    for s,f,M in sorted(best,reverse=True,key=lambda x:x[0]):
        if all(abs(f-j)>=54 for j in seeds):seeds[f]=M
    def propagate():
        choices={f:[] for f in frames}
        for f,v in seeds.items():
            start=v
            if not sane(start): raise ValueError(f'Check orientation at {f}')
            choices[f].append((0,f,start,[],[],'auto'))
            for step in [-6,6]:
                M=start
                for g in range(f+step,f+step*32,step):
                    if g not in frames or g in seeds:break
                    link=motion(g-step,g,'flow') or motion(g-step,g,'SIFT')
                    if link is None:break
                    T,a,b,mode=link
                    M=M@T
                    if not sane(M):break
                    choices[g].append((abs(g-f),f,M,a,b,mode))
        return choices
    return propagate()
