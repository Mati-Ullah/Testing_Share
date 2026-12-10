# Play analysis (Touhid), Stage 1: baseline

**Question:** the tracker says who holds the puck in each frame. What actually happened in the play?

This module reads the tracker's `possession.csv` and turns it into three levels:

| Level | Meaning |
|---|---|
| **Touch** | One spell of possession by one player |
| **Event** | What happened between two touches: pass, turnover, contest |
| **Play** | A chain of touches from start to finish, plus how it ended |

No new model and no new labels are needed. It runs on the output of
`02_notebooks/hockey_combined_tracker_possession_colab.ipynb`.

## Files

| File | What it is |
|---|---|
| `play_analysis.py` | The module and command-line tool |
| `play_analysis_colab.ipynb` | Colab notebook: finds the clip's CSVs in Drive, runs the analysis, shows results |
| `requirements.txt` | numpy, pandas, matplotlib |
| `clip1_results/` | Output for clip1: `touches.csv`, `events.csv`, `plays.csv`, `team_summary.csv`, `play_by_play.txt`, `timeline.png` |

## How to run

```
pip install -r requirements.txt
python play_analysis.py --possession ../04_tracking_clip1/clip1_s0_e1797_sz1280_c0.05_possession.csv --out clip1_results --clip clip1 --fps 59.94
```

Optional inputs: `--players <players.csv>` (catches tracker ID breaks) and
`--track <track.csv>` (pass distance and puck speed).

## Event rules

| From → to | Extra evidence | Event |
|---|---|---|
| Same team, different player | none | Pass |
| Same team, no gap, no `players.csv` | could be an ID change | Pass, flagged "check video" |
| Different teams | contested within 0.25 s | Turnover: takeaway in a puck battle |
| Different teams | puck travelled loose | Turnover: interception or loose puck won |
| Different teams | neither | Turnover: possession lost |
| A → brief B (under 0.15 s) → A | B only poked at it | Contest, A keeps the puck |
| Either team unknown (?) | none | Change, team unknown |

A play ends when nobody holds the puck for more than 1.0 s.

## Stage 1 results: clip1, 30 s, `possession.csv` only

8 plays, 21 touches: 3 passes, 2 turnovers, 4 contests, 4 changes with an unknown team.

| Team | Touches | Puck time (s) | Passes | Turnovers lost | Share of known puck time |
|---|---|---|---|---|---|
| A | 6 | 0.6 | 1 | 1 | 8% |
| B | 11 | 6.7 | 2 | 1 | 92% |
| ? | 4 | 1.0 | 0 | 0 | – |

Showcase, play 7 (20.2–24.4 s): B#167 survives a poke and passes to B#298, who loses the
puck in a battle to A#206. A#206 then passes to A#186, who sends it into open ice.

## Known limitations (to be addressed in later stages)

- **No accuracy figure yet.** No event has been checked against the video.
- Ran on `possession.csv` only. Two passes (B#49 → B#51, A#206 → A#186) may really be tracker ID changes.
- 4 of 21 touches have an unknown team.
- Positions are screen pixels, not rink coordinates, so there are no zones.
- "Open ice" mixes shots, dumps and clears. There is no shot detection yet.
- Only one 30-second clip has been analysed.

## Roadmap

- **Stage 2:** run with real `players.csv` and `track.csv`, run on clip3 (the demo clip), and check every event against the video to report pass and turnover accuracy.
- **Stage 3:** shot detection (puck speed toward the goal box) and a v1 → v3 comparison.
