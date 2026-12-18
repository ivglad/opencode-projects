// Soft Radar: a 5x5 dot grid whose lit head sweeps clockwise around the
// square rings, leaving a fading trail. Geometry matches Desktop's spinner.

const span = 5;
const size = 2;
const pitch = 3;
const dim = 0.2;
const loopSeconds = 1.8;
const fade = [1, 0.987, 0.934, 0.812, 0.599, 0.384, 0.238, 0.143, 0.081, 0.041, 0.017, 0.004, 0];
const trail = fade.map((level, index) => [index * 4, round(0.55 * level)]).concat([[100, 0]]);

function round(value) {
    return Math.round(value * 1000) / 1000;
}

function frac(value) {
    return value - Math.floor(value);
}

function levelAt(stops, percent) {
    const next = stops.findIndex(entry => entry[0] >= percent);
    if (next <= 0) return stops[0] ? stops[0][1] : 0;
    const [p0, l0] = stops[next - 1];
    const [p1, l1] = stops[next];
    return l0 + ((l1 - l0) * (percent - p0)) / (p1 - p0 || 1);
}

function angle(cell) {
    return frac(Math.atan2(cell.gx, -cell.gy) / (2 * Math.PI));
}

function headStops(behind, ahead) {
    const edge = 1.5;
    const off = ahead / 2 + edge;
    const on = 100 - behind / 2;
    const stops = [
        [0, 1],
        [ahead / 2, 1],
        [off, levelAt(trail, off)],
    ];
    for (const stop of trail) {
        if (stop[0] > off && stop[0] < 100 && stop[0] < on - edge) stops.push(stop);
    }
    stops.push([on - edge, 0], [on, 1], [100, 1]);
    return stops;
}

function layout() {
    const placed = Array.from({ length: span * span }, (_, index) => {
        const cell = {
            gx: (index % span) - (span - 1) / 2,
            gy: Math.floor(index / span) - (span - 1) / 2,
        };
        return { cell, at: angle(cell), steady: cell.gx === 0 && cell.gy === 0 };
    });
    const ringOf = cell => Math.max(Math.abs(cell.gx), Math.abs(cell.gy));
    const keys = placed.map(dot => {
        if (dot.steady) return '';
        const others = placed.filter(other =>
            other !== dot && !other.steady && ringOf(other.cell) === ringOf(dot.cell));
        const behind = Math.min(...others.map(other => frac(dot.at - other.at)));
        const ahead = Math.min(...others.map(other => frac(other.at - dot.at)));
        return round(behind) + ' ' + round(ahead);
    });
    const unique = [...new Set(keys.filter(key => key !== ''))];
    const curves = unique.map(key => {
        const [behind, ahead] = key.split(' ').map(Number);
        return headStops(behind * 100, ahead * 100);
    });
    return {
        curves,
        dots: placed.map((dot, index) => ({
            x: round(8 + dot.cell.gx * pitch - size / 2),
            y: round(8 + dot.cell.gy * pitch - size / 2),
            size,
            at: round(dot.at),
            steady: dot.steady,
            curve: Math.max(0, unique.indexOf(keys[index])),
        })),
    };
}

const radar = layout();

function opacity(index, phase) {
    const dot = radar.dots[index];
    const level = dot.steady
        ? trail[0][1]
        : levelAt(radar.curves[dot.curve], frac(phase - dot.at) * 100);
    return round(dim + (1 - dim) * level);
}

module.exports = { dots: radar.dots, opacity, loopSeconds };
