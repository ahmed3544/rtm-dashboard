/* RTM Dashboard - UI */
(function () {
  'use strict';

  var P = window.RTMParser;
  var S = window.RTMSample;
  var STORE = 'rtm-dashboard-v1';
  var THEME_KEY = 'rtm-theme';

  var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  var DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  var C = { teal: '#2dd4bf', purple: '#8b5cf6', blue: '#60a5fa', amber: '#f5b800', silver: '#c3cad6', bronze: '#c07a3a', pink: '#f472b6', grey: '#64748b' };

  var data = null;
  var pending = null;      // parsed import waiting for save
  var filters = { range: 'all', from: '', to: '', shift: 'all', codes: new Set() };
  var lastView = null;

  var nf = new Intl.NumberFormat('en-US');
  function $(sel, root) { return (root || document).querySelector(sel); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmtNum(v) { return v == null ? '—' : nf.format(Math.round(v)); }
  function fmtDur(sec) {
    if (sec == null) return '—';
    var t = Math.round(sec);
    if (t >= 3600) return Math.floor(t / 3600) + 'h ' + String(Math.floor(t % 3600 / 60)).padStart(2, '0') + 'm';
    return Math.floor(t / 60) + 'm ' + String(t % 60).padStart(2, '0') + 's';
  }
  function fmtClock(sec) { if (sec == null) return '—'; var t = Math.round(sec); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); }
  function fmtPct(x, d) { return x == null ? '—' : (x * 100).toFixed(d == null ? 1 : d) + '%'; }
  function fmtHours(sec) { return sec == null ? '—' : (sec / 3600).toFixed(1); }
  function fmtDate(iso) { if (!iso) return '—'; var p = iso.split('-'); return (+p[2]) + ' ' + MONTHS[+p[1] - 1]; }
  function fmtDateLong(iso) { if (!iso) return '—'; var p = iso.split('-'); var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); return DAYS[d.getUTCDay()] + ' ' + (+p[2]) + ' ' + MONTHS[+p[1] - 1]; }
  function isoAdd(iso, days) { var p = iso.split('-'); var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + days)); return d.toISOString().slice(0, 10); }
  function medalIcon(kind) {
    var color = kind === 'gold' ? C.amber : kind === 'silver' ? C.silver : C.bronze;
    return '<span class="medal" title="' + kind + '"><svg viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M8 3h8v5a4 4 0 0 1-8 0V3Z" fill="' + color + '"/>' +
      '<path d="M8 4H5v2a3 3 0 0 0 3 3M16 4h3v2a3 3 0 0 1-3 3" stroke="' + color + '" stroke-width="1.6" fill="none"/>' +
      '<path d="M12 12v4M9 20h6l-1.2-3.6h-3.6L9 20Z" fill="' + color + '"/></svg></span>';
  }
  function medalSet(m) {
    if (!m) return '';
    var out = '';
    for (var i = 0; i < (m.gold || 0); i++) out += medalIcon('gold');
    for (var j = 0; j < (m.silver || 0); j++) out += medalIcon('silver');
    for (var k = 0; k < (m.bronze || 0); k++) out += medalIcon('bronze');
    return out ? '<span class="medals">' + out + '</span>' : '';
  }

  /* ------------------------------------------------------------------ data */
  function loadStored() {
    try {
      var raw = localStorage.getItem(STORE);
      if (!raw) return null;
      var d = JSON.parse(raw);
      if (!d || !Array.isArray(d.days) || !d.days.length) return null;
      return d;
    } catch (e) { return null; }
  }
  function saveStored() {
    try { localStorage.setItem(STORE, JSON.stringify(data)); } catch (e) { /* private mode */ }
  }
  function normalize(parsed, source) {
    var agents = {};
    parsed.agents.forEach(function (v, k) { agents[k] = v; });
    return {
      source: source,
      importedAt: new Date().toISOString(),
      stats: parsed.stats,
      agents: agents,
      days: Array.from(parsed.days.values()),
      hourly: Array.from(parsed.hourly.values())
    };
  }
  function sampleData() {
    var s = S.build();
    return normalize(P.parseFiles(s.files), 'sample');
  }
  function dataRange() {
    var min = null, max = null;
    data.days.forEach(function (d) {
      if (!min || d.date < min) min = d.date;
      if (!max || d.date > max) max = d.date;
    });
    return { min: min, max: max };
  }

  /* ------------------------------------------------------------------ view */
  function computeView() {
    var days = data.days, hourly = data.hourly;
    var shiftMap = new Map();
    days.forEach(function (d) { shiftMap.set(d.code + '|' + d.date, P.shiftOf(d)); });
    function inRange(d) { return (!filters.from || d.date >= filters.from) && (!filters.to || d.date <= filters.to); }
    function codeOk(c) { return !filters.codes.size || filters.codes.has(c); }
    function shiftOk(d) { return filters.shift === 'all' || P.shiftOf(d) === filters.shift; }

    var rows = P.aggregate(days, filters.from || null, filters.to || null, filters.codes.size ? filters.codes : null, filters.shift);
    var medals = P.medals(rows);

    var t = { trials: 0, answered: 0, talkSec: 0, durSec: 0, loginSec: 0, pauseSec: 0, followSec: 0, auxOther: 0, days: 0 };
    var dailyMap = new Map();
    days.forEach(function (d) {
      if (!inRange(d) || !codeOk(d.code) || !shiftOk(d)) return;
      t.trials += d.trials; t.answered += d.answered; t.talkSec += d.talkSec; t.durSec += d.durSec;
      t.loginSec += d.loginSec; t.pauseSec += d.pauseSec; t.followSec += d.followSec; t.auxOther += d.auxOther;
      var cur = dailyMap.get(d.date) || { date: d.date, trials: 0, answered: 0, loginSec: 0 };
      cur.trials += d.trials; cur.answered += d.answered; cur.loginSec += d.loginSec;
      dailyMap.set(d.date, cur);
    });
    var daily = Array.from(dailyMap.values()).sort(function (a, b) { return a.date < b.date ? -1 : 1; });

    var hourMap = new Map();
    hourly.forEach(function (h) {
      if (!inRange(h) || !codeOk(h.code)) return;
      if (filters.shift !== 'all' && shiftMap.get(h.code + '|' + h.date) !== filters.shift) return;
      var cur = hourMap.get(h.hour) || { hour: h.hour, trials: 0, answered: 0 };
      cur.trials += h.trials; cur.answered += h.answered;
      hourMap.set(h.hour, cur);
    });
    var hours = Array.from(hourMap.values()).sort(function (a, b) { return a.hour - b.hour; });
    // per-day average per hour so the chart does not grow with the number of days
    var nDays = Math.max(1, daily.length);
    hours.forEach(function (h) { h.avgTrials = h.trials / nDays; h.avgAnswered = h.answered / nDays; });

    var aux = Math.max(0, t.pauseSec - t.followSec);
    var derived = {
      answerRate: t.trials > 0 ? t.answered / t.trials : null,
      aht: t.answered >= 20 && t.durSec > 0 ? t.durSec / t.answered : null,
      util: t.loginSec > 0 ? Math.min(1, Math.max(0, (t.loginSec - aux) / t.loginSec)) : null,
      occupancy: t.loginSec - t.pauseSec > 0 ? Math.min(1, t.talkSec / (t.loginSec - t.pauseSec)) : null,
      trialsPerHour: t.loginSec > 0 ? t.trials / (t.loginSec / 3600) : null,
      aux: aux
    };

    return { rows: rows, medals: medals, totals: t, derived: derived, daily: daily, hours: hours, nDays: daily.length };
  }

  /* ------------------------------------------------------------------ kpis */
  function renderKpis(v) {
    var t = v.totals, d = v.derived;
    var items = [
      { label: 'Total Trials', sub: 'محاولات صادرة (كل المحاولات)', value: fmtNum(t.trials), accent: C.amber, medal: 'gold' },
      { label: 'Answered', sub: 'نسبة الرد ' + fmtPct(d.answerRate), value: fmtNum(t.answered), accent: C.teal },
      { label: 'AHT', sub: 'متوسط وقت المعالجة', value: fmtClock(d.aht), accent: C.blue },
      { label: 'THT', sub: 'إجمالي وقت المعالجة', value: fmtDur(t.talkSec), accent: C.bronze, medal: 'bronze' },
      { label: 'Utilisation', sub: 'وقت العمل بدون Aux', value: fmtPct(d.util), accent: C.silver, medal: 'silver' },
      { label: 'Login Time', sub: 'ساعات التسجيل (ساعة)', value: fmtHours(t.loginSec), accent: C.purple }
    ];
    $('#kpis').innerHTML = items.map(function (k) {
      return '<div class="kpi" style="--accent:' + k.accent + '">' +
        '<div class="kpi-label">' + (k.medal ? '<span class="medal-dot" style="--accent:' + k.accent + '"></span>' : '') + esc(k.label) + '</div>' +
        '<div class="kpi-value">' + k.value + '</div>' +
        '<div class="kpi-sub">' + esc(k.sub) + '</div>' +
        '</div>';
    }).join('');
  }

  function renderMini(v) {
    var t = v.totals, d = v.derived;
    var items = [
      { k: 'Occupancy', v: fmtPct(d.occupancy) },
      { k: 'محاولة / ساعة', v: d.trialsPerHour == null ? '—' : d.trialsPerHour.toFixed(1) },
      { k: 'Follow up', v: fmtDur(t.followSec) },
      { k: 'Aux وقت', v: fmtDur(d.aux) }
    ];
    $('#miniStats').innerHTML = items.map(function (i) {
      return '<div class="mini"><span>' + esc(i.k) + '</span><b>' + i.v + '</b></div>';
    }).join('');
  }

  /* ---------------------------------------------------------------- charts */
  function card(title, sub, body, wide) {
    return '<div class="card' + (wide ? ' wide' : '') + '"><div class="card-title"><h3>' + esc(title) + '</h3><span>' + esc(sub || '') + '</span></div>' + body + '</div>';
  }

  function svgGroupedBars(labels, series, opts) {
    opts = opts || {};
    var W = opts.width || 360, H = opts.height || 190, padL = 34, padR = 10, padT = 12, padB = 26;
    var all = [];
    series.forEach(function (s) { all = all.concat(s.values); });
    var max = Math.max(1, Math.max.apply(null, all));
    var nice = niceMax(max);
    var gw = (W - padL - padR) / Math.max(1, labels.length);
    var bw = Math.max(3, Math.min(14, (gw - 6) / series.length));
    var svg = '<svg class="chart-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img">';
    for (var g = 0; g <= 4; g++) {
      var yv = nice * g / 4;
      var y = padT + (H - padT - padB) * (1 - g / 4);
      svg += '<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" stroke="rgba(148,163,184,.18)" stroke-width="1"/>';
      svg += '<text x="' + (padL - 6) + '" y="' + (y + 3.5) + '" text-anchor="end" font-size="8.5" fill="#8ea3c4">' + shortNum(yv) + '</text>';
    }
    labels.forEach(function (lab, i) {
      var gx = padL + gw * i;
      series.forEach(function (s, si) {
        var v = s.values[i] || 0;
        var h = (H - padT - padB) * (v / nice);
        var x = gx + (gw - series.length * bw - 3) / 2 + si * bw;
        svg += '<rect x="' + x.toFixed(1) + '" y="' + (H - padB - h).toFixed(1) + '" width="' + (bw - 1.5).toFixed(1) + '" height="' + Math.max(0.8, h).toFixed(1) + '" rx="2.5" fill="' + s.color + '"/>';
      });
      svg += '<text x="' + (gx + gw / 2) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="9" fill="#8ea3c4">' + esc(lab) + '</text>';
    });
    svg += '</svg>';
    return svg;
  }

  function svgLine(labels, series, opts) {
    opts = opts || {};
    var W = opts.width || 360, H = opts.height || 190, padL = 34, padR = 10, padT = 12, padB = 26;
    var all = [];
    series.forEach(function (s) { all = all.concat(s.values); });
    var nice = niceMax(Math.max(1, Math.max.apply(null, all)));
    var n = labels.length;
    function X(i) { return padL + (W - padL - padR) * (n <= 1 ? 0.5 : i / (n - 1)); }
    function Y(v) { return padT + (H - padT - padB) * (1 - v / nice); }
    var svg = '<svg class="chart-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img">';
    for (var g = 0; g <= 4; g++) {
      var y = padT + (H - padT - padB) * (1 - g / 4);
      svg += '<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" stroke="rgba(148,163,184,.18)" stroke-width="1"/>';
      svg += '<text x="' + (padL - 6) + '" y="' + (y + 3.5) + '" text-anchor="end" font-size="8.5" fill="#8ea3c4">' + shortNum(nice * g / 4) + '</text>';
    }
    series.forEach(function (s) {
      var pts = s.values.map(function (v, i) { return X(i).toFixed(1) + ',' + Y(v).toFixed(1); });
      svg += '<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + s.color + '" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>';
      s.values.forEach(function (v, i) {
        svg += '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(v).toFixed(1) + '" r="2.1" fill="' + s.color + '"/>';
      });
    });
    var step = Math.max(1, Math.ceil(n / 7));
    labels.forEach(function (lab, i) {
      if ((n - 1 - i) % step) return;
      svg += '<text x="' + X(i).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="8.5" fill="#8ea3c4">' + esc(lab) + '</text>';
    });
    svg += '</svg>';
    return svg;
  }

  function svgDonut(items, centerTop, centerBottom) {
    var size = 150, r = 56, sw = 21, c = size / 2;
    var total = items.reduce(function (a, b) { return a + b.value; }, 0);
    var circ = 2 * Math.PI * r;
    var off = 0;
    var svg = '<svg viewBox="0 0 ' + size + ' ' + size + '" role="img">';
    svg += '<circle cx="' + c + '" cy="' + c + '" r="' + r + '" fill="none" stroke="rgba(148,163,184,.14)" stroke-width="' + sw + '"/>';
    if (total > 0) {
      items.forEach(function (it) {
        var frac = it.value / total;
        var dash = frac * circ;
        if (dash <= 0) return;
        svg += '<circle cx="' + c + '" cy="' + c + '" r="' + r + '" fill="none" stroke="' + it.color + '" stroke-width="' + sw +
          '" stroke-dasharray="' + (dash - 1.5) + ' ' + (circ - dash + 1.5) + '" stroke-dashoffset="' + (-off) +
          '" transform="rotate(-90 ' + c + ' ' + c + ')" stroke-linecap="butt"/>';
        off += dash;
      });
    }
    svg += '<text x="' + c + '" y="' + (c - 2) + '" text-anchor="middle" class="donut-center">' + esc(centerTop) + '</text>';
    svg += '<text x="' + c + '" y="' + (c + 13) + '" text-anchor="middle" class="donut-center-sub">' + esc(centerBottom) + '</text>';
    svg += '</svg>';
    return svg;
  }
  function legend(items, total) {
    return '<div class="legend">' + items.map(function (it) {
      var pct = total > 0 ? (it.value / total * 100).toFixed(1) + '%' : '—';
      return '<span class="legend-item"><i style="background:' + it.color + '"></i>' + esc(it.label) + ' <b>' + fmtNum(it.value) + '</b> <span class="dim">' + pct + '</span></span>';
    }).join('') + '</div>';
  }
  function niceMax(v) {
    if (v <= 4) return 4;
    var raw = v / 4;
    var mag = Math.pow(10, Math.floor(Math.log10(raw)));
    var norm = raw / mag;
    var step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
    return step * mag * 4;
  }
  function shortNum(v) {
    if (v >= 1000) return (v / 1000).toFixed(v % 1000 === 0 ? 0 : 1) + 'k';
    return String(Math.round(v));
  }

  function renderCharts(v) {
    var gridW = Math.max(300, ($('#charts').clientWidth || 360));
    var twoCol = window.matchMedia('(min-width: 900px)').matches;
    var wideW = Math.max(300, Math.round(gridW - 30));
    var halfW = twoCol ? Math.max(280, Math.round((gridW - 16) / 2 - 30)) : wideW;
    var hours = v.hours;
    var hourLabels = hours.map(function (h) { return h.hour + ':00'; });
    var hourChart = hours.length
      ? svgGroupedBars(hourLabels, [
        { color: C.teal, values: hours.map(function (h) { return h.avgTrials; }) },
        { color: C.purple, values: hours.map(function (h) { return h.avgAnswered; }) }
      ], { width: wideW, height: twoCol ? 210 : 190 }) + '<div class="legend"><span class="legend-item"><i style="background:' + C.teal + '"></i>محاولات (متوسط اليوم)</span><span class="legend-item"><i style="background:' + C.purple + '"></i>مجاب (متوسط اليوم)</span></div>'
      : emptyBox('مفيش مكالمات في الفترة دي');

    var dailyLabels = v.daily.map(function (d) { return fmtDate(d.date); });
    var dailyChart = v.daily.length
      ? svgLine(dailyLabels, [
        { color: C.teal, values: v.daily.map(function (d) { return d.trials; }) },
        { color: C.purple, values: v.daily.map(function (d) { return d.answered; }) }
      ], { width: halfW, height: 190 }) + '<div class="legend"><span class="legend-item"><i style="background:' + C.teal + '"></i>محاولات</span><span class="legend-item"><i style="background:' + C.purple + '"></i>مجاب</span></div>'
      : emptyBox('مفيش أيام في الفترة دي');

    var notAnswered = Math.max(0, v.totals.trials - v.totals.answered);
    var ansItems = [
      { label: 'مجاب', value: v.totals.answered, color: C.teal },
      { label: 'غير مجاب', value: notAnswered, color: C.pink }
    ];
    var ansDonut = '<div class="donut-wrap">' + svgDonut(ansItems, fmtPct(v.derived.answerRate, 0), 'نسبة الرد') + legend(ansItems, v.totals.trials) + '</div>';

    var productive = Math.max(0, v.totals.loginSec - v.totals.pauseSec);
    var timeItems = [
      { label: 'شغل فعلي', value: Math.round(productive / 60), color: C.teal },
      { label: 'Aux (غير Follow up)', value: Math.round(v.derived.aux / 60), color: C.amber },
      { label: 'Follow up', value: Math.round(v.totals.followSec / 60), color: C.purple }
    ];
    var timeDonut = '<div class="donut-wrap">' + svgDonut(timeItems, fmtHours(v.totals.loginSec), 'ساعة تسجيل') + legend(timeItems, timeItems.reduce(function (a, b) { return a + b.value; }, 0)) + '</div>' +
      '<p class="hint" style="margin:6px 0 0">الأرقام بالدقايق.</p>';

    // agent bars sorted by trials
    var sorted = v.rows.slice().sort(function (a, b) { return b.trials - a.trials; });
    var maxTrials = Math.max(1, Math.max.apply(null, sorted.map(function (r) { return r.trials; })));
    var bars = sorted.length ? '<div class="agent-bars">' + sorted.map(function (r) {
      var a = data.agents[r.code] || {};
      return '<div class="agent-bar">' +
        '<span class="ab-name">' + esc(a.name || r.code) + ' ' + medalSet(v.medals.get(r.code)) + '</span>' +
        '<span class="ab-val">' + fmtNum(r.trials) + '</span>' +
        '<span class="ab-track"><span class="ab-fill" style="width:' + (r.trials / maxTrials * 100).toFixed(1) + '%"></span></span>' +
        '</div>';
    }).join('') + '</div>' : emptyBox('مفيش بيانات للموظفين');

    var html = '';
    html += card('المحاولات بالساعة', 'متوسط اليوم', hourChart, true);
    html += card('يوم بيوم', 'المحاولات والرد', dailyChart, true);
    html += card('مجاب / غير مجاب', 'كل الفترة', ansDonut);
    html += card('توزيع وقت التسجيل', 'بالدقايق', timeDonut);
    html += card('المحاولات لكل موظف', 'Gold = Total Trials', bars, true);
    $('#charts').innerHTML = html;
  }

  function emptyBox(msg) {
    return '<div class="empty"><b>مفيش بيانات</b>' + esc(msg) + '</div>';
  }

  /* ----------------------------------------------------------------- table */
  function renderTable(v) {
    if (!v.rows.length) {
      $('#tableCard').innerHTML = '<div class="empty"><b>مفيش بيانات في الفترة دي</b>غيّر الفلاتر أو استورد ملفات جديدة</div>';
      return;
    }
    var compact = window.innerWidth < 560;
    var rows = v.rows.slice().sort(function (a, b) {
      var ma = v.medals.get(a.code) || {}, mb = v.medals.get(b.code) || {};
      return (mb.gold - ma.gold) || (mb.silver - ma.silver) || (mb.bronze - ma.bronze) || (b.trials - a.trials);
    });
    var body = rows.map(function (r, i) {
      var a = data.agents[r.code] || {};
      var m = v.medals.get(r.code);
      var cells = [
        '<td><span class="rank-badge' + (i < 3 ? ' top' : '') + '">' + (i + 1) + '</span></td>',
        '<td class="name">' + esc(a.name || r.code) + '<span class="code">' + esc(r.code) + ' · ' + r.days + ' يوم</span></td>',
        '<td>' + (medalSet(m) || '<span class="dim">—</span>') + '</td>',
        '<td class="num">' + fmtNum(r.trials) + '</td>'
      ];
      cells.push('<td class="num">' + fmtNum(r.answered) + '</td>');
      cells.push('<td class="num">' + fmtPct(r.answerRate, 0) + '</td>');
      cells.push('<td class="num">' + fmtClock(r.aht) + '</td>');
      cells.push('<td class="num">' + fmtDur(r.tht) + '</td>');
      cells.push('<td class="num">' + fmtPct(r.util) + '</td>');
      return '<tr>' + cells.join('') + '</tr>';
    }).join('');

    var legend = '<p class="hint legend-hint">' + medalIcon('gold') + ' أعلى Total Trials · ' + medalIcon('silver') + ' أعلى Utilisation · ' + medalIcon('bronze') + ' أعلى THT — والتعادل بياخد نفس النجمة.</p>';

    if (compact) {
      var list = rows.map(function (r, i) {
        var a = data.agents[r.code] || {};
        var m = v.medals.get(r.code);
        return '<div class="rank-item">' +
          '<span class="rank-badge' + (i < 3 ? ' top' : '') + '">' + (i + 1) + '</span>' +
          '<div class="rank-main">' +
          '<div class="rank-name">' + esc(a.name || r.code) + ' ' + (medalSet(m) || '') + '</div>' +
          '<div class="rank-meta">' +
          '<span><b>' + fmtNum(r.trials) + '</b> Trials</span>' +
          '<span><b>' + fmtDur(r.tht) + '</b> THT</span>' +
          '<span><b>' + fmtPct(r.util) + '</b> Util</span>' +
          '</div></div></div>';
      }).join('');
      $('#tableCard').innerHTML =
        '<div class="card-title"><h3>ترتيب الفريق</h3><span>' + rows.length + ' موظف</span></div>' + legend +
        '<div class="rank-list">' + list + '</div>';
      return;
    }

    var head = ['<th>#</th>', '<th>الموظف</th>', '<th>النجوم</th>', '<th>Total Trials</th>', '<th>مجاب</th>', '<th>نسبة الرد</th>', '<th>AHT</th>', '<th>THT</th>', '<th>Utilisation</th>'];
    $('#tableCard').innerHTML =
      '<div class="card-title"><h3>ترتيب الفريق</h3><span>' + rows.length + ' موظف</span></div>' + legend +
      '<div class="table-wrap"><table><thead><tr>' + head.join('') + '</tr></thead><tbody>' + body + '</tbody></table></div>';
  }

  /* --------------------------------------------------------------- filters */
  function renderFilters() {
    var r = dataRange();
    var codes = Object.keys(data.agents).sort();
    var agentLabel = filters.codes.size ? (filters.codes.size === 1 ? (data.agents[Array.from(filters.codes)[0]] || {}).name || 'موظف واحد' : filters.codes.size + ' موظفين') : 'كل الموظفين';
    var html = '';
    html += '<div class="filter-line">' +
      '<span class="filter-label">الفترة</span>' +
      '<div class="chips" id="rangeChips">' +
      chip('7', 'آخر 7 أيام', filters.range === '7') +
      chip('14', 'آخر 14 يوم', filters.range === '14') +
      chip('all', 'كل الفترة', filters.range === 'all') +
      '</div></div>';
    html += '<div class="filter-line">' +
      '<span class="filter-label">الشيفت</span>' +
      '<div class="chips" id="shiftChips">' +
      chip('all', 'الكل', filters.shift === 'all') +
      chip('8', 'شيفت 8', filters.shift === '8') +
      chip('9', 'شيفت 9', filters.shift === '9') +
      '</div></div>';
    html += '<details class="agents" id="agentsBox"><summary><span>الموظفون: ' + esc(agentLabel) + '</span></summary><div class="agent-list">' +
      codes.map(function (c) {
        var a = data.agents[c] || {};
        return '<label class="agent-opt"><input type="checkbox" value="' + esc(c) + '"' + (filters.codes.has(c) ? ' checked' : '') + '>' +
          esc(a.name || c) + '<span class="code">' + esc(c) + '</span></label>';
      }).join('') + '</div></details>';
    html += '<div class="filter-line"><span class="range-text" id="rangeText"></span>' +
      '<div class="date-range"><input type="date" id="dateFrom" value="' + (filters.from || r.min) + '" min="' + r.min + '" max="' + r.max + '">' +
      '<span class="dim">إلى</span><input type="date" id="dateTo" value="' + (filters.to || r.max) + '" min="' + r.min + '" max="' + r.max + '"></div></div>';
    $('#filters').innerHTML = html;

    $('#rangeChips').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      filters.range = b.dataset.v;
      applyRange();
      render();
    });
    $('#shiftChips').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      filters.shift = b.dataset.v;
      render();
    });
    $('#agentsBox').addEventListener('change', function (e) {
      if (!e.target.matches('input[type=checkbox]')) return;
      if (e.target.checked) filters.codes.add(e.target.value); else filters.codes.delete(e.target.value);
      render();
    });
    $('#dateFrom').addEventListener('change', function (e) { filters.from = e.target.value; filters.range = 'custom'; render(); });
    $('#dateTo').addEventListener('change', function (e) { filters.to = e.target.value; filters.range = 'custom'; render(); });
    if (lastView) updateRangeText(lastView);
  }
  function chip(v, label, active) {
    return '<button class="chip" data-v="' + v + '" aria-pressed="' + (active ? 'true' : 'false') + '">' + esc(label) + '</button>';
  }
  function applyRange() {
    var r = dataRange();
    if (filters.range === 'all') { filters.from = ''; filters.to = ''; return; }
    var n = filters.range === '7' ? 7 : 14;
    filters.to = r.max;
    filters.from = isoAdd(r.max, -(n - 1));
  }
  function updateRangeText(v) {
    var el = $('#rangeText');
    if (!el) return;
    var from = filters.from || dataRange().min;
    var to = filters.to || dataRange().max;
    el.textContent = 'من ' + fmtDateLong(from) + ' إلى ' + fmtDateLong(to) + ' · ' + v.nDays + ' يوم';
  }

  /* ---------------------------------------------------------------- banner */
  function renderBanner() {
    var b = $('#banner');
    var imported = data.importedAt ? new Date(data.importedAt) : null;
    var when = imported ? fmtDate(imported.toISOString().slice(0, 10)) + ' ' + imported.toTimeString().slice(0, 5) : '';
    b.className = 'banner ' + (data.source === 'sample' ? 'is-sample' : 'is-live');
    if (data.source === 'sample') {
      b.innerHTML = '<span class="dot"></span><span><b>بيانات تجريبية</b> — 7 موظفين وهميين عشان تشوف شكل اللوحة. استورد ملفاتك الحقيقية والأرقام هتتغير كلها.</span><button class="btn" id="bannerImport">استيراد</button>';
    } else {
      var s = data.stats || {};
      b.innerHTML = '<span class="dot" style="background:var(--teal)"></span><span>آخر استيراد ' + esc(when) + ' — ' +
        nf.format(s.calls || 0) + ' محاولة من ' + Object.keys(data.agents).length + ' موظف.</span><button class="btn" id="bannerImport">تحديث الملفات</button>';
    }
    b.hidden = false;
    var btn = $('#bannerImport');
    if (btn) btn.addEventListener('click', openModal);
  }

  /* ------------------------------------------------------------------ main */
  function repaint() {
    var v = computeView();
    lastView = v;
    renderKpis(v);
    renderMini(v);
    renderCharts(v);
    renderTable(v);
    updateRangeText(v);
    return v;
  }

  function render() {
    var v = repaint();
    renderFilters();
    $('#brandSub').textContent = (data.source === 'sample' ? 'بيانات تجريبية' : 'بيانات PSE') + ' · ' + Object.keys(data.agents).length + ' موظف';
    void v;
  }

  /* ----------------------------------------------------------------- modal */
  function openModal() {
    pending = null;
    $('#importResult').innerHTML = '';
    $('#btnSave').disabled = true;
    $('#modal').hidden = false;
  }
  function closeModal() { $('#modal').hidden = true; }

  function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    $('#importResult').innerHTML = '<div class="file-row"><span class="fname">جاري القراءة…</span></div>';
    Promise.all(files.map(function (f) {
      return new Promise(function (res) {
        var fr = new FileReader();
        fr.onload = function () { res({ name: f.name, text: String(fr.result || '') }); };
        fr.onerror = function () { res({ name: f.name, text: '' }); };
        fr.readAsText(f, 'utf-8');
      });
    })).then(function (read) {
      var parsed = P.parseFiles(read);
      pending = normalize(parsed, 'imported');
      var rows = parsed.stats.files.map(function (f) {
        var tag = f.type === 'calls' ? 'CDR' : f.type === 'login' ? 'Login' : f.type === 'utilization' ? 'Utilization' : 'غير معروف';
        return '<div class="file-row"><span class="tag' + (f.type === 'unknown' ? ' warn' : '') + '">' + tag + '</span>' +
          '<span class="fname">' + esc(f.name) + '</span><span class="frows">' + f.rows + ' صف</span></div>';
      });
      var stats = parsed.stats;
      var warn = [];
      if (!parsed.days.size) warn.push('مفيش بيانات اتقرأت — اتأكد إن الملفات هي تصدير PSE نفسه.');
      if (stats.skippedLogin) warn.push(stats.skippedLogin + ' صف لوجين متجاهل (وقت غير صالح)');
      if (stats.skippedPause) warn.push(stats.skippedPause + ' صف Pause متجاهل');
      if (stats.files.some(function (f) { return f.type === 'unknown'; })) warn.push('في ملف مش معروف نوعه — هيتجاهل');
      rows.push('<div class="file-row" style="background:transparent;border-style:dashed"><span class="fname">' +
        stats.calls + ' محاولة · ' + stats.answered + ' مجاب · ' + Object.keys(pending.agents).length + ' موظف</span></div>');
      if (warn.length) rows.push('<div class="file-row" style="background:transparent;border-color:transparent"><span class="fname">⚠ ' + esc(warn.join(' · ')) + '</span></div>');
      $('#importResult').innerHTML = rows.join('');
      $('#btnSave').disabled = !parsed.days.size;
    });
  }

  /* ------------------------------------------------------------- listeners */
  function bind() {
    $('#btnImport').addEventListener('click', openModal);
    $('#btnCloseModal').addEventListener('click', closeModal);
    $('#modal').addEventListener('click', function (e) { if (e.target.id === 'modal') closeModal(); });
    var drop = $('#drop'), input = $('#fileInput');
    drop.addEventListener('click', function () { input.click(); });
    input.addEventListener('change', function () { handleFiles(input.files); input.value = ''; });
    ['dragenter', 'dragover'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); });
    });
    drop.addEventListener('drop', function (e) { if (e.dataTransfer && e.dataTransfer.files) handleFiles(e.dataTransfer.files); });
    $('#btnSave').addEventListener('click', function () {
      if (!pending) return;
      data = pending;
      filters.codes = new Set();
      filters.range = 'all'; filters.from = ''; filters.to = '';
      saveStored();
      closeModal();
      renderBanner();
      render();
    });
    $('#btnSample').addEventListener('click', function () {
      data = sampleData();
      filters.codes = new Set();
      filters.range = 'all'; filters.from = ''; filters.to = '';
      saveStored();
      closeModal();
      renderBanner();
      render();
    });
    var rz;
    window.addEventListener('resize', function () {
      clearTimeout(rz);
      rz = setTimeout(function () { repaint(); }, 180);
    });
    $('#btnTheme').addEventListener('click', function () {
      var next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      setTheme(next);
    });
  }

  function setTheme(t) {
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem(THEME_KEY, t); } catch (e) { }
    var meta = document.querySelector('meta[name=theme-color]');
    if (meta) meta.setAttribute('content', t === 'dark' ? '#0a1120' : '#eef2f9');
  }

  /* ------------------------------------------------------------------ boot */
  function boot() {
    var storedTheme = 'dark';
    try { storedTheme = localStorage.getItem(THEME_KEY) || 'dark'; } catch (e) { }
    setTheme(storedTheme);
    data = loadStored() || sampleData();
    if (!loadStored()) saveStored();
    renderBanner();
    render();
    bind();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
