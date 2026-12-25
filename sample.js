/* RTM Dashboard - sample dialer exports
 * Generates three fake PSE exports (CDR calls, Agent Login Activity, Utilization)
 * in the same shapes the real ones have, so the importer can be exercised end to end.
 * Nothing here is real employee data.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.RTMSample = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  var AGENTS = [
    { code: '5101', name: 'سارة عبد الله', shift: 8, skill: 1.05 },
    { code: '5102', name: 'محمد طارق', shift: 8, skill: 0.96 },
    { code: '5103', name: 'مريم حسن', shift: 8, skill: 1.0 },
    { code: '5104', name: 'كريم صابر', shift: 9, skill: 0.9 },
    { code: '5105', name: 'هبة فتحي', shift: 9, skill: 1.08 },
    { code: '5106', name: 'أمير نبيل', shift: 9, skill: 0.94 },
    { code: '5107', name: 'دينا كامل', shift: 8, skill: 1.02 }
  ];

  function pad(n) { return String(n).padStart(2, '0'); }

  function clock(day, hour, minute, second) {
    var h24 = hour % 24;
    var ap = h24 >= 12 ? 'PM' : 'AM';
    var h12 = h24 % 12; if (h12 === 0) h12 = 12;
    return pad(day) + '/' + pad(11) + '/2026 ' + pad(h12) + ':' + pad(minute) + ':' + pad(second || 0) + ' ' + ap;
  }

  /* Dec 2026: 12th = Saturday, 25th = Friday */
  function days() {
    var out = [];
    for (var d = 12; d <= 25; d++) {
      var dt = new Date(Date.UTC(2026, 11, d));
      out.push({ day: d, dow: dt.getUTCDay(), iso: '2026-12-' + pad(d) });
    }
    return out;
  }

  function timeStr(day, h, m, s) {
    var ap = h >= 12 ? 'PM' : 'AM';
    var h12 = h % 12; if (h12 === 0) h12 = 12;
    return pad(day) + '/12/2026 ' + pad(h12) + ':' + pad(m) + ':' + pad(s || 0) + ' ' + ap;
  }

  function build() {
    var rnd = mulberry32(20261225);
    var callRows = [], loginRows = [], pauseRows = [];
    var list = days();

    AGENTS.forEach(function (a, ai) {
      var offDay = (a.shift === 8 ? 5 : 6); // fixed weekly off, one per agent group
      list.forEach(function (d, di) {
        if (d.dow === offDay) return;                      // weekly off
        if ((di + ai) % 9 === 0) return;                   // occasional extra day off
        var startH = a.shift;
        var startM = Math.floor(rnd() * 4);
        var login = startH * 3600 + startM * 60 + Math.floor(rnd() * 50);
        var shiftLen = 8 * 3600 + 30 * 60 + Math.floor(rnd() * 900);
        var logout = login + shiftLen;

        loginRows.push(
          '"' + a.code + '-' + a.name + '","' + timeStr(d.day, Math.floor(login / 3600), Math.floor(login % 3600 / 60), login % 60) +
          '","' + timeStr(d.day, Math.floor(logout / 3600), Math.floor(logout % 3600 / 60), logout % 60) +
          '","' + shiftLen + '"'
        );

        // pauses: break, lunch, follow up (counts as work in the utilisation rule), meeting
        var pauses = [
          { reason: 'Break', at: login + 2 * 3600 + Math.floor(rnd() * 900), len: 1800 },
          { reason: 'Lunch', at: login + 4 * 3600 + Math.floor(rnd() * 900), len: 1800 },
          { reason: 'Follow up', at: login + 5.5 * 3600 + Math.floor(rnd() * 900), len: 1200 + Math.floor(rnd() * 900) }
        ];
        if (rnd() > 0.6) pauses.push({ reason: 'Meeting', at: login + 6.5 * 3600, len: 900 });
        if (rnd() > 0.75) pauses.push({ reason: 'Coaching', at: login + 7 * 3600, len: 600 });
        pauses.forEach(function (p) {
          var from = p.at, to = p.at + p.len;
          pauseRows.push(
            '"' + a.code + '-' + a.name + '","' + timeStr(d.day, Math.floor(from / 3600), Math.floor(from % 3600 / 60), from % 60) +
            '","' + timeStr(d.day, Math.floor(to / 3600), Math.floor(to % 3600 / 60), to % 60) +
            '","' + p.reason + '","' + p.len + '"'
          );
        });

        // calls: trials across the shift, peaks late morning and late afternoon
        var trials = Math.round((34 + rnd() * 26) * a.skill);
        var answeredRate = 0.58 + rnd() * 0.24;
        for (var i = 0; i < trials; i++) {
          var u = rnd();
          // weighted hour pick
          var hourPick = u < 0.3 ? 10 + Math.floor(rnd() * 2)
            : u < 0.6 ? 12 + Math.floor(rnd() * 2)
            : u < 0.85 ? 16 + Math.floor(rnd() * 2)
            : 8 + Math.floor(rnd() * 10);
          var hh = Math.min(19, Math.max(startH, hourPick));
          var mm = Math.floor(rnd() * 60), ss = Math.floor(rnd() * 60);
          var answered = rnd() < answeredRate;
          var handling = answered ? 90 + Math.floor(rnd() * 330) : 0;
          var wrap = answered ? 12 + Math.floor(rnd() * 40) : 6 + Math.floor(rnd() * 10);
          var id = '2026' + pad(d.day) + pad(hh) + pad(mm) + pad(ss) + pad(ai) + pad(i % 100);
          callRows.push(
            '"' + id + '","' + timeStr(d.day, hh, mm, ss) + '","Outbound","' + a.name + ' <' + a.code + '>","+2010' + (10000000 + Math.floor(rnd() * 8999999)) +
            '","' + (answered ? 'ANSWERED' : (rnd() > 0.5 ? 'NO ANSWER' : 'BUSY')) + '","' + handling + '","' + (handling + wrap) + '","' + id + '"'
          );
        }
        // a few inbound calls (must not count as trials)
        for (var k = 0; k < 3; k++) {
          var hid = '9' + pad(d.day) + pad(ai) + pad(k) + '0000';
          callRows.push(
            '"' + hid + '","' + timeStr(d.day, startH + 3, 10 + k * 7, 5) + '","Inbound","' + a.name + ' <' + a.code + '>","+2010' + (10000000 + Math.floor(rnd() * 8999999)) +
            '","ANSWERED","120","140","' + hid + '"'
          );
        }
      });
    });

    var callsCsv = ['CDR Call Log - PSE export',
      '"ID","Time","Communication Type","Call From","Call To","Last Status","Handling Duration","Total duration","Call Leg ID"'
    ].concat(callRows).join('\r\n');

    var loginCsv = ['Agent Login Activity',
      '"Agent","Logged In","Logged Out","Total Login Time"'
    ].concat(loginRows).join('\r\n');

    var pauseCsv = ['Utilization',
      '"Agent","Pause","Unpause","Pause Reason","Total Pause Time"'
    ].concat(pauseRows).join('\r\n');

    return {
      files: [
        { name: 'sample-cdr-calls.csv', text: callsCsv },
        { name: 'sample-login-activity.csv', text: loginCsv },
        { name: 'sample-utilization.csv', text: pauseCsv }
      ],
      agents: AGENTS.map(function (a) { return { code: a.code, name: a.name }; })
    };
  }

  return { build: build, agents: AGENTS };
});
