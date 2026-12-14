# Play analysis, Stage 3: shot detection (prototype)

**Question:** in Stage 1 and 2 a play could end with "puck sent into open ice (shot, dump or clear)".
Can we tell when it was a **shot on goal**?

## Method (`shot_detection.py`)

The goal boxes are not saved by the tracker, but goalies are tracked as their own class, so the
**goalie's position stands in for the goal**. After each skater's touch ends, the code follows the
puck for 1 second and calls it a shot when:

- **Long range:** the puck moves fast (peak speed of at least 500 px/s) and towards a goalie, ending
  within 1.2 goalie heights of him, starting at least 1.5 goalie heights away.
- **Close range:** the skater loses the puck right at the goalie, and the goalie is the next player
  to touch it within 0.5 s.
- A skater never shoots at his own team's goalie (when both teams are known).

Outcome: "save / goalie touched", "rebound to <player>", or "no clear outcome".

```
python shot_detection.py --touches <stage2 touches.csv> --track <track.csv> --players <players.csv> --out <folder> --clip clip1
```

## Results on clip1 and clip3

Video check: from video frames (AI-assisted), confirmed by Touhid.

| Clip | Time | Kind | Shooter → goalie | Outcome (code) | Video check |
|---|---|---|---|---|---|
| clip1 | 0:20.6 | close range | B#167 → G#280 | save / goalie touched | **Correct:** Boston #167 at the crease, Carolina goalie stops it, #167 gets the rebound |
| clip1 | 0:26.5 | long range | B#311 → G#231 | no clear outcome | **Unsure:** puck leaves #311 and next appears beside the Carolina net; camera pans, could be a shot or a dump-in |
| clip3 | 0:15.0 | long range | A#304 → G#145 | rebound to B#169 | **Wrong:** puck is rimmed along the boards behind the net, not shot |

**Missed:** the save at clip3 0:23.9 (San Jose goalie #225), because the puck was hidden in a crowd.

**Summary:** 3 shots detected, 1 correct, 1 unsure, 1 wrong, and 1 missed. The idea works for clear
chances near the goalie. Pucks travelling along the boards behind the net are mistaken for shots.

## Next improvements

- Use the goal boxes from the detector (0.977 mAP50) instead of the goalie position, and ignore puck
  paths behind the goal line.
- Use rink zones from Khash's mini-map to tell shots from dump-ins and clears.
- Test on more clips with hand-labelled shots.

## Files

| File | What it is |
|---|---|
| `shot_detection.py` | The shot detection code (runs after `play_analysis.py`) |
| `shots_clip1.csv`, `shots_clip3.csv` | Detected shots |
| `shot_check_clip1_26s.jpg`, `shot_check_clip3_15s.jpg` | Video frames used to check the two long-range shots |
