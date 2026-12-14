"""
RinkVision - Play analysis, Stage 3: shot detection
===================================================

Adds shots on goal to the output of play_analysis.py.

Idea: a shot is the moment a skater's touch ends and the puck then moves FAST and TOWARDS a
goalie. Goalies are tracked as their own class ('goaltender') in players.csv, so the goalie's
position stands in for the goal (the goal boxes themselves are not saved by the tracker).

For every touch that ends (from touches.csv), look at the puck for the next `window_s` seconds:
  - peak puck speed            >= min_speed_px_s
  - puck gets closer to the nearest goalie, ending within `near_goalie` goalie heights of him,
    and the distance shrinks by at least `min_approach` (share of the start distance)
  - the shooter is not that goalie, is not on the goalie's team (when both teams are known), and is at least `min_start` goalie heights away from him
Also counted, as a "close range" chance: the skater loses the puck within `min_start` goalie
heights of the goalie and the goalie is the next player to touch it within 0.5 s.
Outcome of the shot:
  - "save / goalie touched": the next holder is the goalie, or the puck stops at the goalie
  - "rebound to <team>#<id>": a skater picks the puck up near the goalie within 1 s
  - "no clear outcome": puck lost from view near the goal (blocked, wide, or out of camera)

Inputs: touches.csv (from play_analysis.py), track.csv, players.csv
Output: shots.csv

Run:
    python shot_detection.py --touches clip1_v2/touches.csv --track clip1_..._track.csv \
        --players clip1_..._players.csv --out clip1_v2 --clip clip1
"""
from __future__ import annotations

import argparse
import os
from dataclasses import dataclass

import numpy as np
import pandas as pd


@dataclass
class ShotSettings:
    fps: float = 59.94
    window_s: float = 1.0        # how long after the touch to follow the puck
    min_speed_px_s: float = 500  # peak puck speed that counts as a shot (passes are mostly slower)
    near_goalie: float = 1.2     # puck must end within this many goalie heights of the goalie
    min_approach: float = 0.4    # distance to goalie must shrink by at least this share
    min_start: float = 1.5       # shooter at least this many goalie heights from the goalie


def load(touches_csv, track_csv, players_csv):
    t = pd.read_csv(touches_csv)
    tr = pd.read_csv(track_csv).set_index("frame")
    pl = pd.read_csv(players_csv)
    pl["h"] = pl.y2 - pl.y1
    return t, tr, pl


def goalies_at(pl, f):
    g = pl[(pl.cls == "goaltender") & (pl.frame == f)]
    return g[["id", "fx", "fy", "h"]].to_numpy()


def find_shots(t, tr, pl, s: ShotSettings, clip: str) -> pd.DataFrame:
    win = int(round(s.window_s * s.fps))
    goalie_ids = set(pl.loc[pl.cls == "goaltender", "id"])
    rows = []
    t = t.sort_values("last_hold").reset_index(drop=True)
    for i, r in t.iterrows():
        if r.holder_id in goalie_ids:
            continue
        f0 = int(r.last_hold)
        seg = tr.loc[f0:f0 + win, ["trk_x", "trk_y"]].dropna()
        if len(seg) < 4:
            continue
        g0 = goalies_at(pl, f0)
        if len(g0) == 0:
            continue
        p0 = seg.iloc[0].to_numpy()
        # nearest goalie to the puck at the end of the window
        pend = seg.iloc[-1].to_numpy()
        gi = np.argmin(np.hypot(g0[:, 1] - pend[0], g0[:, 2] - pend[1]))
        gid, gx, gy, gh = g0[gi]
        # follow that goalie through the window (he moves a little)
        gtrack = pl[(pl.id == gid) & (pl.frame.between(f0, f0 + win))].set_index("frame")[["fx", "fy", "h"]]
        if gtrack.empty:
            continue
        gtrack = gtrack.reindex(seg.index).ffill().bfill()
        gy_mid = gtrack.fy - 0.4 * gtrack.h          # aim at the goalie's body, not his skates
        d = np.hypot(seg.trk_x - gtrack.fx, seg.trk_y - gy_mid) / gtrack.h
        speed = np.hypot(np.diff(seg.trk_x), np.diff(seg.trk_y)) / (np.diff(seg.index) / s.fps)
        peak = float(np.nanmax(speed)) if len(speed) else 0.0
        dmin_i = int(np.argmin(d.to_numpy()))
        d_start, d_min = float(d.iloc[0]), float(d.iloc[dmin_i])
        gteam = pl.loc[pl.id == gid, "team"].mode()
        if len(gteam) and gteam.iat[0] in ("A", "B") and r.team == gteam.iat[0]:
            continue                                  # a skater does not shoot at his own goalie
        nxt = t[(t.first_hold > f0) & (t.first_hold <= f0 + int(2 * s.fps))].head(1)
        long_shot = (peak >= s.min_speed_px_s and d_min <= s.near_goalie and d_start >= s.min_start
                     and (d_start - d_min) / d_start >= s.min_approach)
        # close-range chance: skater loses the puck right at the goalie, and the goalie is next to touch it
        close_shot = (d_start < s.min_start and not nxt.empty and nxt.holder_id.iat[0] == gid
                      and nxt.first_hold.iat[0] - f0 <= int(0.5 * s.fps))
        if not (long_shot or close_shot):
            continue
        if not nxt.empty and nxt.holder_id.iat[0] == gid:
            outcome = "save / goalie touched"
        elif not nxt.empty:
            outcome = f"rebound to {nxt.team.iat[0]}#{int(nxt.holder_id.iat[0])}"
        elif d_min <= 0.6:
            outcome = "save / goalie touched"
        else:
            outcome = "no clear outcome (blocked, wide or out of view)"
        rows.append(dict(clip=clip, kind="close range" if close_shot and not long_shot else "long range", frame=f0, time_s=round(f0 / s.fps, 2), play_id=int(r.play_id),
                         shooter=f"{r.team}#{int(r.holder_id)}", goalie=f"G#{int(gid)}",
                         peak_speed_px_s=round(peak), start_dist_gh=round(d_start, 2),
                         min_dist_gh=round(d_min, 2), outcome=outcome))
    return pd.DataFrame(rows, columns=["clip", "kind", "frame", "time_s", "play_id", "shooter", "goalie",
                                       "peak_speed_px_s", "start_dist_gh", "min_dist_gh", "outcome"])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--touches", required=True)
    ap.add_argument("--track", required=True)
    ap.add_argument("--players", required=True)
    ap.add_argument("--out", default="play_out")
    ap.add_argument("--clip", default="clip")
    ap.add_argument("--fps", type=float, default=ShotSettings.fps)
    ap.add_argument("--min-speed", type=float, default=ShotSettings.min_speed_px_s)
    a = ap.parse_args()
    s = ShotSettings(fps=a.fps, min_speed_px_s=a.min_speed)
    shots = find_shots(*load(a.touches, a.track, a.players), s, a.clip)
    os.makedirs(a.out, exist_ok=True)
    shots.to_csv(os.path.join(a.out, "shots.csv"), index=False)
    print(shots.to_string(index=False) if len(shots) else "No shots found.")


if __name__ == "__main__":
    main()
