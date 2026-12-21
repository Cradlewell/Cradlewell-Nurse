// Her marker on the visit map: the crawling baby (the family app's picture, 73 x 58, facing left) in pieces, so its
// hands and legs can crawl while she moves. The body keeps the sleeves; each limb swings from its shoulder or hip.
// Opposite hand and leg step together (gait A, then B half a step later): a limb lifts while it swings forward, then
// pushes back on the ground. Used by VisitMap.jsx (phone) and VisitMap.web.jsx (browser).
// Sizes and positions here are in the picture's own pixels (73 x 58); the files are 4 times larger (292 x 232), enlarged
// smoothly once, so the baby stays sharp on a phone screen (3 screen pixels to a point) instead of being stretched there.
export const BABY_W = 73, BABY_H = 58;
export const CRAWL_MS = 800; // one crawl step: both pairs of limbs once
const SWING_DEG = 8; // how far a limb swings each way
const LIFT = 2.5; // how high a limb lifts while it swings forward (picture pixels)
export const BOB = 1.5; // how much the body rises twice a step (picture pixels)

export const BODY = require('../assets/images/baby/body.png');
// Drawn in this order (the far hand and the knee behind the near hand and the foot). pivot: in the piece's own pixels.
export const LIMBS = [
    { key: 'knee', src: require('../assets/images/baby/knee.png'), left: 41, top: 42, width: 15, height: 12, pivot: [7, 0], gait: 'B' },
    { key: 'handBack', src: require('../assets/images/baby/hand-back.png'), left: 14, top: 40, width: 13, height: 13, pivot: [10, 0], gait: 'B' },
    { key: 'foot', src: require('../assets/images/baby/foot.png'), left: 53, top: 40, width: 15, height: 13, pivot: [1, 1], gait: 'A' },
    { key: 'handFront', src: require('../assets/images/baby/hand-front.png'), left: 24, top: 42, width: 12, height: 14, pivot: [6, 0], gait: 'A' },
];

// Where a limb is over one step (0..1): [step, rotate (deg), lift (px)]. Facing left, a positive turn swings it forward.
// Gait A swings forward in the first half, gait B in the second.
export const GAIT = {
    A: [[0, -SWING_DEG, 0], [0.25, 0, -LIFT], [0.5, SWING_DEG, 0], [1, -SWING_DEG, 0]],
    B: [[0, SWING_DEG, 0], [0.5, -SWING_DEG, 0], [0.75, 0, -LIFT], [1, SWING_DEG, 0]],
};
