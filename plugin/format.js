// Display helpers shared by the sidebar and its tests.

function shortAge(now, then) {
    if (!Number.isFinite(now) || !Number.isFinite(then) || then <= 0) return '';
    const seconds = Math.floor((now - then) / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(seconds / 3600);
    const days = Math.floor(seconds / 86400);
    if (seconds < 60) return 'now';
    if (minutes < 60) return minutes + 'm';
    if (hours < 24) return hours + 'h';
    if (days < 7) return days + 'd';
    if (days < 35) return Math.floor(days / 7) + 'w';
    if (Math.floor(days / 30) < 12) return Math.floor(days / 30) + 'mo';
    return Math.max(1, Math.floor(days / 365)) + 'y';
}

module.exports = { shortAge };
