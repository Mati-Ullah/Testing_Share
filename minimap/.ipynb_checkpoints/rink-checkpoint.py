"""Top-down hockey rink template for the mini map.

Everything is measured in feet (NHL rink: 200 x 85 ft) and converted to
pixels with SCALE. Later steps map player positions into these same
feet coordinates, so the rink and the dots always line up.
"""
import cv2
import numpy as np

RINK_W, RINK_H = 200, 85   # feet
SCALE = 4                  # pixels per foot -> 800 x 340 image
CORNER_R = 28              # corner radius in feet

RED = (40, 40, 200)        # OpenCV uses BGR
BLUE = (200, 90, 30)
BOARDS = (60, 60, 60)


def ft(x, y):
    """Feet -> pixel coordinates (rounded to ints for OpenCV)."""
    return int(round(x * SCALE)), int(round(y * SCALE))


def draw_rink():
    img = np.full((RINK_H * SCALE, RINK_W * SCALE, 3), 255, np.uint8)
    r = CORNER_R

    # Boards: straight edges + rounded corners
    cv2.line(img, ft(r, 0), ft(RINK_W - r, 0), BOARDS, 2)
    cv2.line(img, ft(r, RINK_H), ft(RINK_W - r, RINK_H), BOARDS, 2)
    cv2.line(img, ft(0, r), ft(0, RINK_H - r), BOARDS, 2)
    cv2.line(img, ft(RINK_W, r), ft(RINK_W, RINK_H - r), BOARDS, 2)
    axes = (r * SCALE, r * SCALE)
    cv2.ellipse(img, ft(r, r), axes, 0, 180, 270, BOARDS, 2)
    cv2.ellipse(img, ft(RINK_W - r, r), axes, 0, 270, 360, BOARDS, 2)
    cv2.ellipse(img, ft(RINK_W - r, RINK_H - r), axes, 0, 0, 90, BOARDS, 2)
    cv2.ellipse(img, ft(r, RINK_H - r), axes, 0, 90, 180, BOARDS, 2)

    # Lines: goal lines (11 ft from ends), blue lines, centre red line
    for x in (11, RINK_W - 11):
        cv2.line(img, ft(x, 3), ft(x, RINK_H - 3), RED, 1)
    for x in (75, 125):
        cv2.line(img, ft(x, 0), ft(x, RINK_H), BLUE, 4)
    cv2.line(img, ft(100, 0), ft(100, RINK_H), RED, 4)

    # Centre circle + dot
    cv2.circle(img, ft(100, 42.5), 15 * SCALE, BLUE, 1)
    cv2.circle(img, ft(100, 42.5), 4, BLUE, -1)

    # End-zone faceoff circles (20 ft out from the goal lines, 22 ft off centre)
    for x in (31, RINK_W - 31):
        for y in (20.5, 64.5):
            cv2.circle(img, ft(x, y), 15 * SCALE, RED, 1)
            cv2.circle(img, ft(x, y), 4, RED, -1)

    # Neutral-zone dots (5 ft inside each blue line)
    for x in (70, 130):
        for y in (20.5, 64.5):
            cv2.circle(img, ft(x, y), 4, RED, -1)

    return img


if __name__ == "__main__":
    cv2.imwrite("rink_template.png", draw_rink())
    print("Saved rink_template.png")
