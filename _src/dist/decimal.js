"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.D = exports.Decimal = void 0;
/** Decimal arithmetic for finite JS numeric inputs; avoid float errors at container boundaries. */
class Decimal {
    n;
    d;
    constructor(n, d) {
        this.n = n;
        this.d = d;
    }
    static from(x) {
        if (!Number.isFinite(x))
            throw new RangeError('non-finite');
        const [mantissa, exp = '0'] = String(x).toLowerCase().split('e');
        const [whole, frac = ''] = mantissa.split('.');
        const shift = Number(exp) - frac.length;
        const digits = BigInt(whole + frac);
        return shift >= 0 ? new Decimal(digits * 10n ** BigInt(shift), 1n) : new Decimal(digits, 10n ** BigInt(-shift));
    }
    static reduce(n, d) {
        if (d === 0n)
            throw new RangeError('division by zero');
        if (d < 0n) {
            n = -n;
            d = -d;
        }
        let a = n < 0n ? -n : n, b = d;
        while (b) {
            const r = a % b;
            a = b;
            b = r;
        }
        return new Decimal(n / a, d / a);
    }
    add(b) { return Decimal.reduce(this.n * b.d + b.n * this.d, this.d * b.d); }
    sub(b) { return Decimal.reduce(this.n * b.d - b.n * this.d, this.d * b.d); }
    mul(b) { return Decimal.reduce(this.n * b.n, this.d * b.d); }
    div(b) { return Decimal.reduce(this.n * b.d, this.d * b.n); }
    ceil() {
        const q = this.n / this.d;
        const r = this.n % this.d;
        const v = Number(q + (r > 0n ? 1n : 0n));
        if (!Number.isSafeInteger(v))
            throw new RangeError('container count overflow');
        return v;
    }
    number() {
        const v = Number(this.n) / Number(this.d);
        if (!Number.isFinite(v) || (v === 0 && this.n !== 0n))
            throw new RangeError('numeric overflow/underflow');
        return v;
    }
}
exports.Decimal = Decimal;
exports.D = Decimal.from;
