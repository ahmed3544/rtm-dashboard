/* RTM Dashboard - dialer export parser
 * Port of the KPI import logic that already runs in Tech-Source (PRs #120-#123),
 * so the same PSE exports parse the same way here.
 *
 * Handles both record styles the dialer produces:
 *   - records separated by newlines (ordinary CSV)
 *   - records separated by a space (quoted fields, comma between fields)
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.RTMParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var EXT_RE = /<(\d{4})>/;
  var LOGIN_MAX = 57600;   // 16h  - rows above this are treated as bad rows
  var PAUSE_MAX = 14400;   // 4h   - same guard the app uses

  function pad(n) { return String(n).padStart(2, '0'); }

  /* ---------------------------------------------------------------- records */
  /* spaces=true reproduces the older exports that separate records with a space;
     the current exports separate records with newlines, which is tried first. */
  function splitRecords(text, spaces) {
    var rows = [], cur = [], field = '', q = false;
    var a = String(text).replace(/^\uFEFF/, '');
    for (var i = 0; i < a.length; i++) {
      var ch = a[i];
      if (q) {
        if (ch === '"') {
          if (a[i + 1] === '"') { field += '"'; i++; } else { q = false; }
        } else { field += ch; }
      } else if (ch === '"') {
        q = true;
      } else if (ch === ',' || ch === '\t') {
        cur.push(field); field = '';
      } else if ((spaces && ch === ' ') || ch === '\r' || ch === '\n') {
        if (ch === '\r' && (a[i + 1] === ' ' || a[i + 1] === '\n')) i++;
        cur.push(field); field = '';
        if (cur.some(function (c) { return c !== ''; })) rows.push(cur);
        cur = [];
      } else {
        field += ch;
      }
    }
    if (field !== '' || cur.length) {
      cur.push(field);
      if (cur.some(function (c) { return c !== ''; })) rows.push(cur);
    }
    return rows;
  }

  /* header row = first cell === first && row contains col (same rule as the app) */
  function headerRows(rows, first, col) {
    var i = -1;
    for (var k = 0; k < rows.length; k++) {
      if (rows[k][0] === first && rows[k].indexOf(col) >= 0) { i = k; break; }
    }
    if (i < 0) return [];
    var hdr = rows[i];
    return rows.slice(i + 1).map(function (r) {
      var o = {};
      for (var j = 0; j < hdr.length; j++) o[hdr[j]] = r[j] == null ? '' : r[j];
      return o;
    });
  }

  function getCI(row, name) {
    var keys = Object.keys(row);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].trim().toLowerCase() === name) return row[keys[i]];
    }
    return '';
  }

  /* ------------------------------------------------------------- value types */
  function parseDate(v) {
    if (v == null) return null;
    var s = String(v).trim().replace(/\s+/g, ' ');
    if (!s) return null;
    var m = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?$/i.exec(s);
    if (m) {
      var d = +m[1], mo = +m[2], y = +m[3], h = +m[4], mi = +m[5], ap = m[7];
      if (ap) {
        ap = ap.toUpperCase();
        if (ap === 'PM' && h < 12) h += 12;
        if (ap === 'AM' && h === 12) h = 0;
      }
      if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
      return { date: y + '-' + pad(mo) + '-' + pad(d), hour: h, minute: mi };
    }
    m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s);
    if (m) {
      return { date: m[1] + '-' + m[2] + '-' + m[3], hour: +m[4], minute: +m[5] };
    }
    return null;
  }

  function parseDuration(v) {
    if (v == null) return 0;
    var s = String(v).trim();
    if (!s) return 0;
    if (s.indexOf(':') > -1) {
      var parts = s.split(':').map(Number);
      if (parts.some(isNaN)) return 0;
      var sec = 0;
      for (var i = 0; i < parts.length; i++) sec = sec * 60 + parts[i];
      return sec;
    }
    var n = Number(s.replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? n : 0;
  }

  function agentFromField(v) {
    var s = String(v || '').trim();
    var m = /^(\d{3,6})\s*[-–]?\s*(.*)$/.exec(s);
    if (m) return { code: m[1], name: m[2].trim() };
    return { code: '', name: s };
  }

  function extensionOf(row) {
    var cand = ['Call From', 'Call To', 'Extension', 'Agent', 'Login ID'];
    for (var i = 0; i < cand.length; i++) {
      var v = getCI(row, cand[i].toLowerCase());
      var m = EXT_RE.exec(v || '');
      if (m) return m[1];
    }
    return '';
  }

  /* -------------------------------------------------------------- detection */
  function detectType(text, rows) {
    var head = String(text).slice(0, 400);
    if (/Call Leg ID/.test(head)) return 'calls';
    if (/Agent Login Activity/i.test(head)) return 'login';
    if (/Utilization/i.test(head)) return 'utilization';
    var r = rows || splitRecords(text, false);
    for (var i = 0; i < Math.min(r.length, 60); i++) {
      var row = r[i];
      if (row.indexOf('Communication Type') > -1 && row.indexOf('Last Status') > -1) return 'calls';
      if (row.indexOf('Logged In') > -1 && row.indexOf('Total Login Time') > -1) return 'login';
      if (row.indexOf('Pause Reason') > -1 && row.indexOf('Total Pause Time') > -1) return 'utilization';
    }
    return 'unknown';
  }

  function looksLikeTable(rows) {
    for (var i = 0; i < Math.min(rows.length, 200); i++) {
      if (rows[i][0] === 'ID' || rows[i][0] === 'Agent') return true;
    }
    return false;
  }

  /* newline records first (current exports); fall back to space-separated records */
  function rowsFor(text) {
    var r1 = splitRecords(text, false);
    if (looksLikeTable(r1)) return r1;
    var r2 = splitRecords(text, true);
    return looksLikeTable(r2) ? r2 : r1;
  }

  /* ---------------------------------------------------------------- parsing */
  function parseFiles(files) {
    var out = {
      days: new Map(),
      hourly: new Map(),
      agents: new Map(),
      stats: { calls: 0, answered: 0, login: 0, pause: 0, skippedCalls: 0, skippedLogin: 0, skippedPause: 0, files: [] }
    };

    function day(code, date) {
      var k = code + '|' + date;
      var r = out.days.get(k);
      if (!r) {
        r = {
          code: code, date: date, trials: 0, answered: 0, talkSec: 0, durSec: 0,
          loginSec: 0, pauseSec: 0, followSec: 0, auxOther: 0,
          firstLogin: null, lastLogout: null
        };
        out.days.set(k, r);
      }
      return r;
    }

    function hour(code, date, h) {
      var k = code + '|' + date + '|' + h;
      var r = out.hourly.get(k);
      if (!r) { r = { code: code, date: date, hour: h, trials: 0, answered: 0 }; out.hourly.set(k, r); }
      return r;
    }

    function agent(code, name) {
      if (!code) return;
      var a = out.agents.get(code);
      if (!a) { a = { code: code, name: name || '' }; out.agents.set(code, a); }
      else if (!a.name && name) a.name = name;
    }

    var trialSeen = new Set(), answeredSeen = new Set();

    files.forEach(function (f) {
      var text = f.text || '';
      var type = f.type || detectType(text);
      out.stats.files.push({ name: f.name || '', type: type, rows: 0 });
      var rec = out.stats.files[out.stats.files.length - 1];
      var rows = rowsFor(text);

      if (type === 'calls') {
        var crows = headerRows(rows, 'ID', 'Communication Type');
        if (!crows.length) crows = headerRows(rows, 'ID', 'Last Status');
        rec.rows = crows.length;
        crows.forEach(function (r) {
          var t = parseDate(getCI(r, 'time'));
          if (!t) return;
          var dir = String(getCI(r, 'communication type') || getCI(r, 'direction') || '').toLowerCase();
          var ext = extensionOf(r);
          var id = String(r['ID'] || '').trim();
          if (!ext || !id) { out.stats.skippedCalls++; return; }
          var outbound = dir.indexOf('outbound') === 0;
          if (!outbound) return;

          var tk = ext + '|' + id;
          if (!trialSeen.has(tk)) {
            trialSeen.add(tk);
            day(ext, t.date).trials++;
            hour(ext, t.date, t.hour).trials++;
            out.stats.calls++;
          }
          var status = String(getCI(r, 'last status') || '').toUpperCase();
          if (status !== 'ANSWERED') return;
          if (answeredSeen.has(tk)) return;
          answeredSeen.add(tk);
          var d = day(ext, t.date);
          d.answered++;
          d.talkSec += parseDuration(getCI(r, 'handling duration'));
          d.durSec += parseDuration(getCI(r, 'total duration'));
          hour(ext, t.date, t.hour).answered++;
          out.stats.answered++;
        });
      } else if (type === 'login') {
        var lrows = headerRows(rows, 'Agent', 'Logged In');
        rec.rows = lrows.length;
        lrows.forEach(function (r) {
          var a = agentFromField(r['Agent']);
          if (!a.code) { out.stats.skippedLogin++; return; }
          agent(a.code, a.name);
          var inAt = parseDate(r['Logged In']);
          var outAt = parseDate(r['Logged Out']);
          var sec = parseDuration(r['Total Login Time']);
          if (!inAt || !outAt || sec <= 0 || sec > LOGIN_MAX) { out.stats.skippedLogin++; return; }
          var d = day(a.code, inAt.date);
          d.loginSec += sec;
          if (d.firstLogin === null || inAt.hour < d.firstLogin) d.firstLogin = inAt.hour;
          if (outAt.hour > (d.lastLogout === null ? -1 : d.lastLogout)) d.lastLogout = outAt.hour;
          out.stats.login++;
        });
      } else if (type === 'utilization') {
        var prows = headerRows(rows, 'Agent', 'Pause Reason');
        rec.rows = prows.length;
        prows.forEach(function (r) {
          var a = agentFromField(r['Agent']);
          if (!a.code) { out.stats.skippedPause++; return; }
          agent(a.code, a.name);
          var pAt = parseDate(r['Pause']);
          var uAt = parseDate(r['Unpause']);
          var sec = parseDuration(r['Total Pause Time']);
          if (!pAt || !uAt || sec <= 0 || sec > PAUSE_MAX) { out.stats.skippedPause++; return; }
          var d = day(a.code, pAt.date);
          d.pauseSec += sec;
          var reason = String(r['Pause Reason'] || '').trim().toLowerCase();
          if (reason === 'follow up' || reason === 'follow-up' || reason === 'followup') d.followSec += sec;
          else d.auxOther += sec;
          out.stats.pause++;
        });
      }
    });

    return out;
  }

  /* --------------------------------------------------------------- rollups */
  function aggregate(days, from, to, codes, shift) {
    var per = new Map();
    days.forEach(function (d) {
      if (from && d.date < from) return;
      if (to && d.date > to) return;
      if (codes && codes.size && !codes.has(d.code)) return;
      if (shift && shift !== 'all' && shiftOf(d) !== shift) return;
      var r = per.get(d.code);
      if (!r) {
        r = { code: d.code, trials: 0, answered: 0, talkSec: 0, durSec: 0, loginSec: 0, pauseSec: 0, followSec: 0, auxOther: 0, days: 0 };
        per.set(d.code, r);
      }
      r.trials += d.trials; r.answered += d.answered; r.talkSec += d.talkSec; r.durSec += d.durSec;
      r.loginSec += d.loginSec; r.pauseSec += d.pauseSec; r.followSec += d.followSec; r.auxOther += d.auxOther;
      r.days++;
    });
    return Array.from(per.values()).map(function (r) {
      var aux = Math.max(0, r.pauseSec - r.followSec);
      r.util = r.loginSec > 0 ? Math.min(1, Math.max(0, (r.loginSec - aux) / r.loginSec)) : null;
      r.aht = r.answered >= 20 && r.durSec > 0 ? r.durSec / r.answered : null;
      r.tht = r.talkSec > 0 ? r.talkSec : null;
      r.answerRate = r.trials > 0 ? r.answered / r.trials : null;
      r.trialsPerHour = r.loginSec > 0 ? r.trials / (r.loginSec / 3600) : null;
      r.occupancy = r.loginSec - r.pauseSec > 0 ? Math.min(1, r.talkSec / (r.loginSec - r.pauseSec)) : null;
      return r;
    });
  }

  function shiftOf(d) {
    if (d.firstLogin === 8) return '8';
    if (d.firstLogin === 9) return '9';
    return 'other';
  }

  /* One metric per medal (his rule): gold = Total Trials, silver = Utilisation,
     bronze = THT. Highest in each measure takes that medal; ties share it. */
  function medals(rows) {
    var out = new Map();
    rows.forEach(function (r) { out.set(r.code, { gold: 0, silver: 0, bronze: 0 }); });
    function top(value, medal, scale) {
      var list = rows
        .map(function (r) { var v = value(r); return { code: r.code, v: v === null ? null : Math.round(v * scale) / scale }; })
        .filter(function (x) { return x.v !== null && x.v > 0; });
      if (!list.length) return;
      var max = list.reduce(function (m, x) { return x.v > m ? x.v : m; }, -Infinity);
      list.forEach(function (x) { if (x.v === max) out.get(x.code)[medal] += 1; });
    }
    top(function (r) { return r.trials; }, 'gold', 1);
    top(function (r) { return r.util; }, 'silver', 1000);
    top(function (r) { return r.tht; }, 'bronze', 1);
    return out;
  }

  return {
    splitRecords: splitRecords,
    headerRows: headerRows,
    parseDate: parseDate,
    parseDuration: parseDuration,
    detectType: detectType,
    rowsFor: rowsFor,
    parseFiles: parseFiles,
    aggregate: aggregate,
    medals: medals,
    shiftOf: shiftOf
  };
});
