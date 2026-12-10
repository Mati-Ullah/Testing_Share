"""
RinkVision - Play analysis
==========================

Turns the tracker's per-frame possession output into hockey events:

    possession.csv (one row per frame: who holds the puck)
        -> TOUCHES  (one row per spell of possession by one player)
        -> EVENTS   (what happened between two touches: pass, turnover, contest ...)
        -> PLAYS    (a chain of touches that belong together, from start to finish)

Inputs (made by hockey_combined_tracker_possession_colab.ipynb):
    <clip>_..._possession.csv   required   frame, holder_id, holder_team, state, contested, contest_ids
    <clip>_..._track.csv        optional   frame, trk_x, trk_y, status ...   (puck position -> pass length/speed)
    <clip>_..._players.csv      optional   frame, id, team, x1, y1, x2, y2, fx, fy ... (feet -> ID-break check)

Outputs (in --out):
    touches.csv, events.csv, plays.csv, team_summary.csv, play_by_play.txt, timeline.png

Run:
    python play_analysis.py --possession clip1_s0_e1797_sz1280_c0.05_possession.csv \
        [--track clip1_..._track.csv] [--players clip1_s0_e1797_sz1280_players.csv] \
        --out play_out --clip clip1 --fps 59.94
"""
from __future__ import annotations

import argparse
import os
from dataclasses import dataclass, asdict

import numpy as np
import pandas as pd

HOLD_STATES = {"holding", "kept_loose", "kept_hidden"}   # frames where the tracker names a holder
TEAMS = ("A", "B")


# --------------------------------------------------------------------------------------
# Settings (all times in seconds, so they work at 30 or 60 fps)
# --------------------------------------------------------------------------------------
@dataclass
class Settings:
    fps: float = 59.94            # clips are 1280x720 @ 59.9 fps
    min_touch_s: float = 0.15     # holding the puck for less than this = a brief touch (deflection / battle)
    play_gap_s: float = 1.0       # nobody holds the puck for longer than this -> the play is over
    contest_window_s: float = 0.25  # a contested flag this close to a change of team = puck battle
    id_break_dist: float = 0.6    # (players.csv only) new holder's feet this close to the old holder's feet,
    id_break_gap_s: float = 0.25  #   in body heights, within this time -> same skater, the tracker changed his ID
    end_margin_s: float = 0.5     # a play that ends this close to the end of the clip "ran out of video"

    def f(self, seconds: float) -> int:
        """seconds -> frames"""
        return max(1, int(round(seconds * self.fps)))


# --------------------------------------------------------------------------------------
# Loading
# --------------------------------------------------------------------------------------
def load_possession(path: str) -> pd.DataFrame:
    p = pd.read_csv(path)
    need = {"frame", "holder_id", "holder_team", "state"}
    missing = need - set(p.columns)
    if missing:
        raise ValueError(f"{path} is missing columns {missing}")
    p = p.sort_values("frame").reset_index(drop=True)
    p["holder_id"] = pd.to_numeric(p.holder_id, errors="coerce").astype("Int64")
    p["holder_team"] = p.holder_team.fillna("").astype(str).replace({"": "?"})
    p["contested"] = p.get("contested", False)
    p["contested"] = p.contested.astype(str).str.lower().eq("true")
    return p


def load_optional(path: str | None) -> pd.DataFrame | None:
    return pd.read_csv(path) if path and os.path.exists(path) else None


# --------------------------------------------------------------------------------------
# Step 1: touches
# --------------------------------------------------------------------------------------
def build_touches(poss: pd.DataFrame, s: Settings) -> pd.DataFrame:
    """One row per run of frames with the same holder.

    A run includes the 'kept_*' frames that follow the player's last real touch. The touch itself
    is measured on the 'holding' frames only: first_hold .. last_hold.
    """
    h = poss.holder_id.fillna(-1).to_numpy()
    run_id = np.r_[0, np.cumsum(h[1:] != h[:-1])]
    rows = []
    for _, g in poss.assign(run=run_id).groupby("run", sort=True):
        hid = g.holder_id.iat[0]
        if pd.isna(hid):
            continue
        holding = g[g.state == "holding"]
        if holding.empty:                       # never actually touched it (only kept frames)
            continue
        rows.append(dict(holder_id=int(hid), team=g.holder_team.iat[0],
                         first_hold=int(holding.frame.min()), last_hold=int(holding.frame.max()),
                         hold_frames=int(len(holding)), regathers=0))
    return pd.DataFrame(rows, columns=["holder_id", "team", "first_hold", "last_hold", "hold_frames", "regathers"])


def merge_same_holder(t: pd.DataFrame, s: Settings) -> pd.DataFrame:
    """The same skater loses and regains the puck within play_gap_s: still one touch."""
    out = []
    for r in t.to_dict("records"):
        if out and out[-1]["holder_id"] == r["holder_id"] and r["first_hold"] - out[-1]["last_hold"] <= s.f(s.play_gap_s):
            out[-1]["last_hold"] = r["last_hold"]
            out[-1]["hold_frames"] += r["hold_frames"]
            out[-1]["regathers"] += 1 + r["regathers"]
        else:
            out.append(dict(r))
    return pd.DataFrame(out, columns=t.columns)


# --------------------------------------------------------------------------------------
# Optional evidence from the puck track and the player boxes
# --------------------------------------------------------------------------------------
def puck_at(track: pd.DataFrame | None, frame: int):
    if track is None:
        return None
    r = track[(track.frame == frame) & (track.status != "lost")]
    return None if r.empty else (float(r.trk_x.iat[0]), float(r.trk_y.iat[0]))


def feet_near(players: pd.DataFrame | None, pid: int, frame: int, before: bool):
    """Foot point and box height of player pid at the closest frame on or before/after `frame`."""
    if players is None:
        return None
    g = players[players.id == pid]
    g = g[g.frame <= frame] if before else g[g.frame >= frame]
    if g.empty:
        return None
    r = g.loc[g.frame.idxmax()] if before else g.loc[g.frame.idxmin()]
    return float(r.fx), float(r.fy), float(r.y2 - r.y1), int(r.frame)


def is_id_break(players, a: dict, b: dict, s: Settings) -> bool:
    """True when touch b's holder appears where touch a's holder just was: same skater, new tracker ID."""
    if players is None or b["first_hold"] - a["last_hold"] > s.f(s.id_break_gap_s):
        return False
    pa = feet_near(players, a["holder_id"], a["last_hold"], before=True)
    pb = feet_near(players, b["holder_id"], b["first_hold"], before=False)
    if pa is None or pb is None:
        return False
    # if both IDs are on the ice in the same frame, they are two different people
    both = players[(players.frame == b["first_hold"]) & players.id.isin([a["holder_id"], b["holder_id"]])]
    if both.id.nunique() == 2:
        return False
    hgt = max(1.0, (pa[2] + pb[2]) / 2)
    return np.hypot(pa[0] - pb[0], pa[1] - pb[1]) / hgt <= s.id_break_dist


def merge_id_breaks(t: pd.DataFrame, players, s: Settings) -> tuple[pd.DataFrame, int]:
    if players is None or t.empty:
        return t, 0
    out, n = [], 0
    for r in t.to_dict("records"):
        if out and (r["team"] == out[-1]["team"] or "?" in (r["team"], out[-1]["team"])) and is_id_break(players, out[-1], r, s):
            out[-1]["last_hold"] = r["last_hold"]
            out[-1]["hold_frames"] += r["hold_frames"]
            out[-1]["id_alias"] = f"{out[-1].get('id_alias', out[-1]['holder_id'])}/{r['holder_id']}"
            if out[-1]["team"] == "?":
                out[-1]["team"] = r["team"]
            n += 1
        else:
            out.append(dict(r))
    return pd.DataFrame(out), n


# --------------------------------------------------------------------------------------
# Step 2: what happened between two touches
# --------------------------------------------------------------------------------------
def describe_gap(poss: pd.DataFrame, a_end: int, b_start: int) -> dict:
    """States in the frames after touch a and before touch b."""
    g = poss[(poss.frame > a_end) & (poss.frame < b_start)]
    open_ice = g.state.isin(["loose", "kept_loose"]).sum()
    hidden = g.state.isin(["none", "kept_hidden"]).sum()
    if len(g) <= 3:                      # 0-3 frames (< 0.05 s): the tracker saw no gap at all
        how = "direct exchange"
    elif open_ice >= hidden:
        how = "puck travelled in open ice"
    else:
        how = "puck out of sight"
    return dict(gap_frames=int(len(g)), open_frames=int(open_ice), hidden_frames=int(hidden), how=how)


def contested_near(poss: pd.DataFrame, a_end: int, b_start: int, s: Settings) -> bool:
    w = s.f(s.contest_window_s)
    g = poss[(poss.frame >= a_end - w) & (poss.frame <= b_start + w)]
    return bool(g.contested.any())


def classify(a: dict, b: dict, contested: bool, gap: dict, id_checked: bool) -> tuple[str, str]:
    ta, tb = a["team"], b["team"]
    if ta in TEAMS and tb in TEAMS:
        if ta == tb:
            if gap["how"] == "direct exchange" and not id_checked:
                return "pass", f"team {ta} keeps the puck (could be a tracker ID change: check video)"
            return "pass", f"team {ta} keeps the puck"
        if contested:
            return "turnover", "takeaway in a puck battle"
        if gap["how"] == "puck travelled in open ice":
            return "turnover", "interception / loose puck won"
        return "turnover", "possession lost"
    return "change", "team of one player unknown"


def build_events(t: pd.DataFrame, poss: pd.DataFrame, track, s: Settings, id_checked: bool = False) -> pd.DataFrame:
    rows = []
    recs = t.to_dict("records")
    for i in range(1, len(recs)):
        a, b = recs[i - 1], recs[i]
        if a["play_id"] != b["play_id"]:
            continue
        gap = describe_gap(poss, a["last_hold"], b["first_hold"])
        cont = contested_near(poss, a["last_hold"], b["first_hold"], s)
        etype, detail = classify(a, b, cont, gap, id_checked)
        p0, p1 = puck_at(track, a["last_hold"]), puck_at(track, b["first_hold"])
        dist = float(np.hypot(p1[0] - p0[0], p1[1] - p0[1])) if p0 and p1 else np.nan
        dt = (b["first_hold"] - a["last_hold"]) / s.fps
        rows.append(dict(play_id=a["play_id"], frame=b["first_hold"], time_s=round(b["first_hold"] / s.fps, 2),
                         type=etype, detail=detail,
                         from_id=a["holder_id"], from_team=a["team"], to_id=b["holder_id"], to_team=b["team"],
                         gap_s=round(dt, 2), how=gap["how"], contested=cont,
                         puck_dist_px=round(dist, 1) if not np.isnan(dist) else np.nan,
                         puck_speed_px_s=round(dist / dt, 1) if dt > 0 and not np.isnan(dist) else np.nan))
    ev = pd.DataFrame(rows)
    return mark_contested_touches(ev, t, s)


def mark_contested_touches(ev: pd.DataFrame, t: pd.DataFrame, s: Settings) -> pd.DataFrame:
    """A -> brief B -> A: B only poked at the puck. Not two turnovers, one contest that A survived."""
    if ev.empty:
        return ev
    brief = set(t.loc[t.brief, "touch_id"])
    to_touch = dict(zip(zip(t.play_id, t.first_hold), t.touch_id))
    ev = ev.copy()
    for i in range(len(ev) - 1):
        e1, e2 = ev.iloc[i], ev.iloc[i + 1]
        mid = to_touch.get((e1.play_id, e1.frame))
        if (mid in brief and e1.play_id == e2.play_id and e1.to_id == e2.from_id
                and e1.from_team == e2.to_team and e1.from_team in TEAMS and e1.to_team != e1.from_team):
            ev.loc[ev.index[i], ["type", "detail"]] = ["contest", f"brief touch by {e1.to_team}#{e1.to_id}"]
            ev.loc[ev.index[i + 1], ["type", "detail"]] = ["contest", f"team {e1.from_team} wins it back"]
    return ev


# --------------------------------------------------------------------------------------
# Step 3: plays
# --------------------------------------------------------------------------------------
def assign_plays(t: pd.DataFrame, s: Settings) -> pd.DataFrame:
    t = t.reset_index(drop=True).copy()
    gap = t.first_hold - t.last_hold.shift()
    t["play_id"] = (gap.isna() | (gap > s.f(s.play_gap_s))).cumsum().astype(int)
    t["touch_id"] = np.arange(1, len(t) + 1)
    return t


def how_play_ended(poss: pd.DataFrame, last_hold: int, next_start: int | None, s: Settings) -> str:
    clip_end = int(poss.frame.max())
    stop = next_start if next_start is not None else clip_end + 1
    if next_start is None and clip_end - last_hold <= s.f(s.end_margin_s):
        return "clip ended"
    after = poss[(poss.frame > last_hold) & (poss.frame < stop)].head(s.f(s.play_gap_s) * 2)
    if after.empty:
        return "clip ended"
    loose = after.state.isin(["loose", "kept_loose"]).sum()
    hidden = after.state.isin(["none", "kept_hidden"]).sum()
    if loose >= hidden:
        return "puck sent into open ice (shot, dump or clear), nobody picked it up"
    return "puck went out of sight (boards, crowd, camera)"


def label(r) -> str:
    alias = r.get("id_alias") if isinstance(r, dict) else getattr(r, "id_alias", None)
    pid = alias if isinstance(alias, str) and alias else r["holder_id"] if isinstance(r, dict) else r.holder_id
    team = r["team"] if isinstance(r, dict) else r.team
    return f"{team}#{pid}"


def build_plays(t: pd.DataFrame, ev: pd.DataFrame, poss: pd.DataFrame, s: Settings) -> pd.DataFrame:
    rows = []
    starts = t.groupby("play_id").first_hold.min().to_dict()
    ids = sorted(starts)
    for k, pid in enumerate(ids):
        tt = t[t.play_id == pid]
        e = ev[ev.play_id == pid] if not ev.empty else ev
        n = lambda typ: int((e.type == typ).sum()) if not e.empty else 0
        nxt = starts[ids[k + 1]] if k + 1 < len(ids) else None
        f0, f1 = int(tt.first_hold.min()), int(tt.last_hold.max())
        teams_seq = [x for x in tt.team if x in TEAMS]
        rows.append(dict(
            play_id=pid, start_frame=f0, end_frame=f1,
            start_s=round(f0 / s.fps, 2), end_s=round(f1 / s.fps, 2), duration_s=round((f1 - f0) / s.fps, 2),
            touches=len(tt), players=tt.holder_id.nunique(),
            sequence=" -> ".join(label(r) for r in tt.to_dict("records")),
            started_by=label(tt.iloc[0].to_dict()), ended_with=label(tt.iloc[-1].to_dict()),
            team_start=teams_seq[0] if teams_seq else "?", team_end=teams_seq[-1] if teams_seq else "?",
            passes=n("pass"), turnovers=n("turnover"), contests=n("contest"), unknown_changes=n("change"),
            ending=how_play_ended(poss, f1, nxt, s)))
    return pd.DataFrame(rows)


def team_summary(t: pd.DataFrame, ev: pd.DataFrame, s: Settings) -> pd.DataFrame:
    rows = []
    for team in (*TEAMS, "?"):
        tt = t[t.team == team]
        e_from = ev[ev.from_team == team] if not ev.empty else ev
        passes = int((e_from.type == "pass").sum()) if not ev.empty else 0
        lost = int((e_from.type == "turnover").sum()) if not ev.empty else 0
        won = int(((ev.to_team == team) & (ev.type == "turnover")).sum()) if not ev.empty else 0
        rows.append(dict(team=team, touches=len(tt), players_used=tt.holder_id.nunique(),
                         puck_time_s=round(tt.control_s.sum(), 1),
                         passes=passes, turnovers_lost=lost, turnovers_won=won,
                         pass_success=round(passes / (passes + lost), 2) if passes + lost else np.nan))
    out = pd.DataFrame(rows)
    known = out[out.team.isin(TEAMS)].puck_time_s.sum()
    out["share_of_known_puck_time"] = (out.puck_time_s / known).round(2).where(out.team.isin(TEAMS)) if known else np.nan
    return out


# --------------------------------------------------------------------------------------
# Step 4: human-readable output
# --------------------------------------------------------------------------------------
def mmss(sec: float) -> str:
    return f"{int(sec // 60):d}:{sec % 60:04.1f}"


def play_by_play(t, ev, plays, s: Settings, clip: str) -> str:
    out = [f"PLAY-BY-PLAY  {clip}   ({len(plays)} plays, {len(t)} touches)", "=" * 72]
    for p in plays.itertuples():
        out.append(f"\nPlay {p.play_id}  [{mmss(p.start_s)} - {mmss(p.end_s)}, {p.duration_s:.1f} s]  "
                   f"{p.touches} touch(es), {p.passes} pass(es), {p.turnovers} turnover(s)")
        tt = t[t.play_id == p.play_id].to_dict("records")
        ee = ev[ev.play_id == p.play_id].to_dict("records") if not ev.empty else []
        out.append(f"  {mmss(tt[0]['first_hold'] / s.fps)}  START  {label(tt[0])} picks up the puck")
        for e, nxt in zip(ee, tt[1:]):
            extra = ""
            if not np.isnan(e.get("puck_dist_px", np.nan)):
                extra = f", puck moved {e['puck_dist_px']:.0f} px"
            out.append(f"  {mmss(e['time_s'])}  {e['type'].upper():<9}{e['from_team']}#{e['from_id']} -> {label(nxt)}"
                       f"  ({e['detail']}; {e['how']}, {e['gap_s']:.2f} s{extra})")
        last = tt[-1]
        out.append(f"  {mmss(last['last_hold'] / s.fps)}  END    {label(last)} - {p.ending}")
    return "\n".join(out)


def draw_timeline(t, ev, plays, poss, s: Settings, path: str, clip: str):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    colour = {"A": "#E8823A", "B": "#3A7BD5", "?": "#9AA0A6"}
    lane = {"A": 2, "B": 1, "?": 0}
    fig, ax = plt.subplots(figsize=(14, 3.6))
    for p in plays.itertuples():
        ax.axvspan(p.start_s, p.end_s, color="#000000", alpha=0.05, lw=0)
        ax.text((p.start_s + p.end_s) / 2, 2.62, f"P{p.play_id}", ha="center", va="bottom", fontsize=8, color="#555")
    for r in t.itertuples():
        x0, x1 = r.first_hold / s.fps, max(r.last_hold, r.first_hold + 1) / s.fps
        ax.barh(lane[r.team], x1 - x0, left=x0, height=0.55, color=colour[r.team], edgecolor="white", lw=0.5)
        if x1 - x0 > 0.45:
            ax.text((x0 + x1) / 2, lane[r.team], str(getattr(r, "id_alias", None) if isinstance(getattr(r, "id_alias", None), str) else r.holder_id),
                    ha="center", va="center", fontsize=7, color="white")
    mk = {"pass": ("^", "#2E9E5B"), "turnover": ("X", "#D93025"), "contest": ("o", "#6F6F6F"), "change": ("s", "#9AA0A6")}
    if not ev.empty:
        for typ, (m, c) in mk.items():
            e = ev[ev.type == typ]
            if len(e):
                ax.scatter(e.time_s, [2.95] * len(e), marker=m, color=c, s=46, label=typ, zorder=3)
    ax.set_yticks([0, 1, 2, 2.95]); ax.set_yticklabels(["team ?", "team B", "team A", "events"])
    ax.set_xlim(poss.frame.min() / s.fps, poss.frame.max() / s.fps); ax.set_ylim(-0.5, 3.3)
    ax.set_xlabel("time in clip (s)")
    ax.set_title(f"{clip}: who had the puck, and what happened between touches", loc="left", fontsize=11)
    ax.legend(loc="upper right", bbox_to_anchor=(1.0, -0.18), ncol=4, frameon=False, fontsize=8)
    for sp in ("top", "right", "left"):
        ax.spines[sp].set_visible(False)
    ax.tick_params(axis="y", length=0)
    plt.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)


# --------------------------------------------------------------------------------------
# Pipeline
# --------------------------------------------------------------------------------------
def analyse(possession_csv, track_csv=None, players_csv=None, s: Settings | None = None):
    s = s or Settings()
    poss = load_possession(possession_csv)
    track = load_optional(track_csv)
    players = load_optional(players_csv)

    t = build_touches(poss, s)
    t, n_breaks = merge_id_breaks(t, players, s)
    t = merge_same_holder(t, s)
    t = assign_plays(t, s)
    t["start_s"] = (t.first_hold / s.fps).round(2)
    t["end_s"] = (t.last_hold / s.fps).round(2)
    t["control_s"] = ((t.last_hold - t.first_hold + 1) / s.fps).round(2)   # first to last touch, incl. puck hidden under him
    t["brief"] = (t.last_hold - t.first_hold + 1) < s.f(s.min_touch_s)
    ev = build_events(t, poss, track, s, id_checked=players is not None)
    plays = build_plays(t, ev, poss, s)
    teams = team_summary(t, ev, s)
    info = dict(frames=len(poss), id_breaks_merged=n_breaks, used_track=track is not None,
                used_players=players is not None, **asdict(s))
    return poss, t, ev, plays, teams, info


def main():
    ap = argparse.ArgumentParser(description="RinkVision play analysis")
    ap.add_argument("--possession", required=True)
    ap.add_argument("--track")
    ap.add_argument("--players")
    ap.add_argument("--out", default="play_out")
    ap.add_argument("--clip", default="clip")
    ap.add_argument("--fps", type=float, default=Settings.fps)
    ap.add_argument("--play-gap", type=float, default=Settings.play_gap_s)
    ap.add_argument("--min-touch", type=float, default=Settings.min_touch_s)
    a = ap.parse_args()

    s = Settings(fps=a.fps, play_gap_s=a.play_gap, min_touch_s=a.min_touch)
    poss, t, ev, plays, teams, info = analyse(a.possession, a.track, a.players, s)
    os.makedirs(a.out, exist_ok=True)
    cols = ["touch_id", "play_id", "holder_id", "team", "start_s", "end_s", "control_s", "hold_frames", "brief", "regathers",
            "first_hold", "last_hold"] + (["id_alias"] if "id_alias" in t else [])
    t[cols].to_csv(f"{a.out}/touches.csv", index=False)
    ev.to_csv(f"{a.out}/events.csv", index=False)
    plays.to_csv(f"{a.out}/plays.csv", index=False)
    teams.to_csv(f"{a.out}/team_summary.csv", index=False)
    txt = play_by_play(t, ev, plays, s, a.clip)
    open(f"{a.out}/play_by_play.txt", "w").write(txt + "\n")
    draw_timeline(t, ev, plays, poss, s, f"{a.out}/timeline.png", a.clip)
    print(txt)
    print("\nTeam summary\n", teams.to_string(index=False))
    print("\nRun info:", {k: info[k] for k in ("frames", "id_breaks_merged", "used_track", "used_players")})


if __name__ == "__main__":
    main()
