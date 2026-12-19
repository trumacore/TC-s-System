"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.invalid = exports.missing = exports.ok = void 0;
exports.check = check;
const ok = (value) => ({ status: 'ok', value });
exports.ok = ok;
const missing = (...fields) => ({ status: 'missing', fields });
exports.missing = missing;
const invalid = (...fields) => ({ status: 'invalid', fields });
exports.invalid = invalid;
function check(fields, positive = []) {
    const bad = [], absent = [];
    for (const [key, value] of Object.entries(fields)) {
        if (value === null)
            absent.push(key);
        else if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (positive.includes(key) && value === 0))
            bad.push(key);
    }
    return bad.length ? (0, exports.invalid)(...bad) : absent.length ? (0, exports.missing)(...absent) : (0, exports.ok)(true);
}
