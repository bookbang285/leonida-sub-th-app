// GET /api/policy -> {"min_app": "X.Y.Z"} from env MIN_APP_VERSION, else DEFAULT_MIN_APP (1.7.0).
// No GitHub call, no token, no D1: old apps (<= 1.6.12) get the "update required" card.
"use strict";
const g = require("./_gh");

module.exports = g.policy;
module.exports.DEFAULT_MIN_APP = g.DEFAULT_MIN_APP;
