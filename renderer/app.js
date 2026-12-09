/* College Timetable — desktop renderer.
 * Timetable module only. Offline-first: every edit autosaves to a local
 * JSON file on the PC (via preload). Firebase sync is optional.
 * Design kept from the web Phase 1 board: green = major, amber = minor,
 * classes stacked with NO gap — only a thin separator line.
 */
(function () {
  'use strict';

  var DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var BLOCKS = [{ label: 'Mon–Wed', days: ['Mon', 'Tue', 'Wed'] }, { label: 'Thu–Sat', days: ['Thu', 'Fri', 'Sat'] }];
  var SUPER_ADMIN = 'faisalzia.com@gmail.com';

  var state = null;          // full local data
  var dept = 'IT';           // department toggle (CS / IT)
  var view = 'board';
  var classFilter = 'active'; // active | completed
  var selected = null;       // {classKey, blockIndex, periodIndex, day?}
  var openMenuFor = null;
  var undoStack = [];
  var saveTimer = null;
  var firebaseCfg = null;
  var pendingImport = null;
  var editingCell = null;
  var sheetTeachers = null; // null = all teachers
  var teacherBoardTeacher = null;

  var $ = function (id) { return document.getElementById(id); };
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // ---------- state helpers ----------
  function cellKey(classKey, day, period) { return classKey + '|' + day + '|' + period; }
  function cellMap() {
    var m = {};
    (state.cells || []).forEach(function (c) { m[cellKey(c.classKey, c.day, c.periodIndex)] = c; });
    return m;
  }
  var _cellMap = null;
  function getCell(classKey, day, period) { if (!_cellMap) _cellMap = cellMap(); return _cellMap[cellKey(classKey, day, period)] || null; }
  function setCell(classKey, day, period, subject, teacher) {
    var existing = getCell(classKey, day, period);
    if (existing) { existing.subject = subject; existing.teacher = teacher; }
    else state.cells.push({ classKey: classKey, day: day, periodIndex: period, subject: subject, teacher: teacher, level: 'BS' });
    _cellMap = null;
  }
  function clearCell(classKey, day, period) {
    state.cells = state.cells.filter(function (c) { return !(c.classKey === classKey && c.day === day && c.periodIndex === period); });
    _cellMap = null;
  }
  function classByKey(k) { return (state.classes || []).find(function (c) { return c.classKey === k; }); }
  function isMinor(subject) { return (state.minorSubjects || []).indexOf(subject) !== -1; }
  function addMaster(subject, teacher) {
    if (subject && state.subjects.indexOf(subject) === -1) state.subjects.push(subject);
    if (teacher && state.teachers.indexOf(teacher) === -1) state.teachers.push(teacher);
  }
  function markChanged(classKey) {
    var cls = classByKey(classKey);
    if (!cls) return;
    cls.draftUpdatedAt = new Date().toISOString();
    if (cls.status === 'published') cls.status = 'changed'; // Live with unpublished changes
  }
  function pushUndo() { undoStack.push(JSON.stringify(state.cells)); if (undoStack.length > 50) undoStack.shift(); }

  function save(immediate) {
    $('saveStatus').textContent = 'Saving…';
    function doSave() {
      window.timetableAPI.saveData(state).then(function () {
        $('saveStatus').textContent = 'Saved ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        if (firebaseCfg && window.FirebaseSync && window.FirebaseSync.isReady()) {
          window.FirebaseSync.pushState(state).catch(function () { /* stay offline, local copy is safe */ });
        }
      });
    }
    if (immediate) { clearTimeout(saveTimer); doSave(); }
    else { clearTimeout(saveTimer); saveTimer = setTimeout(doSave, 600); }
  }

  // ---------- timings ----------
  function lectureTimes() {
    var t = state.timings || {};
    var season = t.season === 'summer' ? t.summer : t.winter;
    var fri = t.friday || season;
    function times(profile) {
      var out = []; var parts = String(profile.start || '08:30').split(':');
      var mins = (+parts[0]) * 60 + (+parts[1] || 0);
      for (var i = 0; i < 6; i++) {
        var a = mins + i * (profile.minutes || 45);
        var b = a + (profile.minutes || 45);
        out.push(fmt(a) + '–' + fmt(b));
      }
      return out;
    }
    function fmt(m) { var h = Math.floor(m / 60), mm = m % 60; return (h < 10 ? '0' : '') + h + ':' + (mm < 10 ? '0' : '') + mm; }
    return { regular: times(season), friday: times(fri) };
  }

  // ---------- clashes ----------
  function computeClashes() {
    var bySlot = {};
    (state.cells || []).forEach(function (c) {
      if (!c.teacher) return;
      var k = c.day + '|' + c.periodIndex + '|' + c.teacher;
      (bySlot[k] = bySlot[k] || []).push(c);
    });
    var merged = new Set();
    (state.mergedGroups || []).forEach(function (g) {
      (g.cells || []).forEach(function (c) { merged.add(c.classKey + '|' + c.day + '|' + c.periodIndex); });
    });
    var clashes = [];
    Object.keys(bySlot).forEach(function (k) {
      var list = bySlot[k].filter(function (c) { return !merged.has(c.classKey + '|' + c.day + '|' + c.periodIndex); });
      var classes = {}; list.forEach(function (c) { classes[c.classKey] = true; });
      if (Object.keys(classes).length > 1) {
        // One clash per course/teacher/day-block, not one per day.
        var parts = k.split('|');
        clashes.push({ teacher: parts[2], day: parts[0], period: +parts[1], cells: list });
      }
    });
    return clashes;
  }
  function clashFor(classKey, day, period) {
    return computeClashes().find(function (cl) {
      return cl.cells.some(function (c) { return c.classKey === classKey && c.day === day && c.periodIndex === period; });
    });
  }
  function inMergedGroup(classKey, day, period) {
    return (state.mergedGroups || []).find(function (g) {
      return (g.cells || []).some(function (c) { return c.classKey === classKey && c.day === day && c.periodIndex === period; });
    });
  }

  // ---------- workload ----------
  function workloadByTeacher() {
    var w = {};
    (state.teachers || []).forEach(function (t) { w[t] = 0; });
    (state.cells || []).forEach(function (c) {
      if (!c.teacher || !c.subject) return;
      var cls = classByKey(c.classKey);
      if (!cls || cls.classStatus === 'Completed') return;
      w[c.teacher] = (w[c.teacher] || 0) + (state.workloadBS || 1.5);
    });
    // Teacher-sheet DIT/Inter slots: one 3-day block = 3 lectures x workloadOther.
    (state.teacherSheetSlots || []).forEach(function (s) {
      w[s.teacher] = (w[s.teacher] || 0) + 3 * (state.workloadOther || 1);
    });
    return w;
  }

  // ---------- AI suggestions (local, from saved data — no outside model) ----------
  function suggestTeachers(subject, classKey, day, period) {
    var counts = {}, free = {};
    (state.cells || []).forEach(function (c) {
      if (c.subject === subject && c.teacher) counts[c.teacher] = (counts[c.teacher] || 0) + 1;
    });
    var load = workloadByTeacher();
    var busy = {};
    (state.cells || []).forEach(function (c) { if (c.day === day && c.periodIndex === period && c.teacher) busy[c.teacher] = true; });
    return Object.keys(counts).map(function (t) {
      return { teacher: t, times: counts[t], free: !busy[t], load: load[t] || 0,
        reason: 'Taught ' + subject + ' before — ' + counts[t] + ' lecture' + (counts[t] > 1 ? 's' : '') + ' · ' + (busy[t] ? 'Busy at this time' : 'Free at this time') + ' · Load ' + (load[t] || 0) + ' a week' };
    }).sort(function (a, b) { return (b.free - a.free) || (b.times - a.times) || (a.load - b.load); }).slice(0, 5);
  }

  // ---------- rendering: board ----------
  function renderLectureHeader() {
    var times = lectureTimes();
    var h = $('lectureHeader'); h.innerHTML = '';
    h.appendChild(el('div', '', 'Class'));
    for (var p = 1; p <= 6; p++) h.appendChild(el('div', '', 'Lecture ' + p + ' · ' + times.regular[p - 1]));
  }

  function classStateLabel(cls) {
    if (cls.status === 'published') return { text: 'Live', cls: 'live', version: cls.publishedVersionNo || '' };
    if (cls.status === 'changed') return { text: 'Live with unpublished changes', cls: 'changed', version: cls.publishedVersionNo || '' };
    return { text: 'Draft', cls: 'draft', version: cls.publishedVersionNo || '' };
  }

  function renderBoard() {
    renderLectureHeader();
    var board = $('classBoard'); board.innerHTML = '';
    var list = (state.classes || []).filter(function (c) { return c.department === dept; });
    var active = list.filter(function (c) { return c.classStatus !== 'Completed'; });
    var completed = list.filter(function (c) { return c.classStatus === 'Completed'; });
    var shown = classFilter === 'completed' ? completed : active;
    $('boardMeta').textContent = list.length + ' classes in ' + dept + ' · ' + active.length + ' running · ' + completed.length + ' completed (off the board)';
    if (!shown.length) {
      board.appendChild(el('p', 'muted', classFilter === 'completed' ? 'No completed classes in this department.' : 'No active classes in this department yet. Use “+ Add a class” or Import from Excel.'));
      return;
    }
    shown.forEach(function (cls) {
      var block = el('div', 'class-block ' + (cls.status === 'published' ? 'published' : 'draft'));
      if (cls.classStatus === 'ExamBreak') block.style.opacity = '0.6';
      BLOCKS.forEach(function (bk, bi) {
        var row = el('div', 'class-row');
        var rail = el('div', 'rail');
        if (bi === 0) {
          rail.appendChild(el('div', 'class-name', cls.classKey + (cls.session ? ' · ' + cls.session : '')));
          var tools = el('div', 'class-tools');
          var optBtn = el('button', 'btn small', 'Class options ▾');
          optBtn.onclick = function () { openClassOptions(cls, optBtn); };
          tools.appendChild(optBtn);
          rail.appendChild(tools);
          var st = classStateLabel(cls);
          var liveLine = el('div', 'live-line');
          var tag = el('span', 'tag ' + st.cls, st.text + (st.version ? ' · ' + st.version : ''));
          liveLine.appendChild(tag);
          if (cls.publishedAt) liveLine.appendChild(document.createTextNode(' ' + new Date(cls.publishedAt).toLocaleDateString() + ' ' + new Date(cls.publishedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })));
          rail.appendChild(liveLine);
        } else {
          rail.appendChild(el('div', 'day-label', bk.label));
        }
        row.appendChild(rail);
        for (var p = 1; p <= 6; p++) row.appendChild(renderBlockCell(cls, bk, p));
        block.appendChild(row);
      });
      board.appendChild(block);
    });
    updatePublishButton();
  }

  function renderBlockCell(cls, bk, period) {
    var cell = el('div', 'cell empty');
    cell.dataset.classKey = cls.classKey; cell.dataset.block = bk.label; cell.dataset.period = period;
    var readOnly = cls.classStatus === 'Completed';
    var firstDay = bk.days[0];
    var dayCells = bk.days.map(function (d) { return getCell(cls.classKey, d, period); }).filter(Boolean);
    var split = dayCells.length > 1 && dayCells.some(function (c, i) { return i && (c.subject !== dayCells[0].subject || c.teacher !== dayCells[0].teacher); });
    if (!split && dayCells.length) {
      cell.classList.remove('empty');
      cell.appendChild(lectureCard(cls, dayCells[0], bk, period, readOnly));
    } else if (split) {
      cell.classList.remove('empty');
      bk.days.forEach(function (d) {
        var c = getCell(cls.classKey, d, period);
        if (c) cell.appendChild(lectureCard(cls, c, bk, period, readOnly, d));
      });
    } else {
      cell.appendChild(el('span', 'day-label', ''));
      if (!readOnly) cell.onclick = function () { openCellEditor(cls, bk, period, firstDay); };
    }
    // Drag & drop: move/swap whole 3-day blocks.
    cell.ondragover = function (e) { e.preventDefault(); };
    cell.ondrop = function (e) {
      e.preventDefault();
      try {
        var data = JSON.parse(e.dataTransfer.getData('text/plain'));
        moveOrSwap(data, { classKey: cls.classKey, block: bk.label, period: period });
      } catch (err) { /* ignore */ }
    };
    return cell;
  }

  function lectureCard(cls, c, bk, period, readOnly, singleDay) {
    var card = el('div', 'lecture-card' + (isMinor(c.subject) ? ' minor' : ''));
    var clash = clashFor(cls.classKey, c.day, c.periodIndex);
    var merged = inMergedGroup(cls.classKey, c.day, c.periodIndex);
    if (clash) card.classList.add('clash');
    if (selected && selected.classKey === cls.classKey && selected.period === period && selected.block === bk.label) card.classList.add('selected');
    card.tabIndex = 0;
    card.draggable = !readOnly;
    card.setAttribute('aria-label', c.subject + ', ' + (c.teacher || 'no teacher') + ', ' + cls.classKey + ' ' + bk.label + ' Lecture ' + period);
    var menuBtn = el('button', 'card-menu-btn', '▾');
    menuBtn.title = 'Options';
    menuBtn.onclick = function (e) { e.stopPropagation(); openCardMenu(cls, c, bk, period, menuBtn); };
    card.appendChild(menuBtn);
    if (!readOnly) {
      var handle = el('span', 'drag-handle', '⠿');
      handle.title = 'Drag to move or swap';
      card.appendChild(handle);
    }
    card.appendChild(el('div', 'subject', c.subject));
    card.appendChild(el('div', 'teacher', c.teacher || 'No teacher yet'));
    if (singleDay) card.appendChild(el('div', 'day-label', singleDay + ' only — split from the 3-day block'));
    if (clash) {
      card.appendChild(el('div', 'flag', 'Clash — ' + c.subject + ' in ' + clash.cells.filter(function (x) { return x.classKey !== cls.classKey; }).map(function (x) { return x.classKey; }).join(', ')));
      var mergeBtn = el('button', 'btn small', 'Merge classes');
      mergeBtn.onclick = function (e) { e.stopPropagation(); mergeClash(clash); };
      card.appendChild(mergeBtn);
    }
    if (merged) card.appendChild(el('div', 'flag', 'Merged with ' + merged.cells.filter(function (x) { return x.classKey !== cls.classKey; }).map(function (x) { return x.classKey; }).join(', ')));
    card.onclick = function () {
      selected = { classKey: cls.classKey, block: bk.label, period: period, day: singleDay || bk.days[0] };
      renderBoard();
      if (!readOnly) openCellEditor(cls, bk, period, singleDay || bk.days[0]);
    };
    card.onkeydown = function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); card.click(); }
      if (e.key === 'Delete' && !readOnly) { e.preventDefault(); pushUndo(); bk.days.forEach(function (d) { clearCell(cls.classKey, d, period); }); markChanged(cls.classKey); save(); renderAll(); }
    };
    card.ondragstart = function (e) {
      e.dataTransfer.setData('text/plain', JSON.stringify({ classKey: cls.classKey, block: bk.label, period: period }));
      e.dataTransfer.effectAllowed = 'move';
    };
    return card;
  }

  function moveOrSwap(from, to) {
    var fromCls = classByKey(from.classKey), toCls = classByKey(to.classKey);
    if (!fromCls || !toCls || fromCls.classStatus === 'Completed' || toCls.classStatus === 'Completed') return;
    var fromBlock = BLOCKS.find(function (b) { return b.label === from.block; });
    var toBlock = BLOCKS.find(function (b) { return b.label === to.block; });
    pushUndo();
    var fromVals = fromBlock.days.map(function (d) { return getCell(from.classKey, d, from.period); });
    var toVals = toBlock.days.map(function (d) { return getCell(to.classKey, d, to.period); });
    fromBlock.days.forEach(function (d, i) {
      if (toVals[i]) setCell(from.classKey, d, from.period, toVals[i].subject, toVals[i].teacher);
      else clearCell(from.classKey, d, from.period);
    });
    toBlock.days.forEach(function (d, i) {
      if (fromVals[i]) setCell(to.classKey, d, to.period, fromVals[i].subject, fromVals[i].teacher);
      else clearCell(to.classKey, d, to.period);
    });
    markChanged(from.classKey); markChanged(to.classKey);
    save(); renderAll();
  }

  function mergeClash(clash) {
    var names = clash.cells.map(function (c) { return c.subject + ' in ' + c.classKey; }).join(', ');
    if (!window.confirm('Merge these classes for ' + clash.teacher + ' at Lecture ' + clash.period + '?\n' + names + '\nThe clash flag will be removed and the classes will show as Merged.')) return;
    pushUndo();
    var id = Date.now();
    state.mergedGroups.push({ id: id, cells: clash.cells.map(function (c) { return { classKey: c.classKey, day: c.day, periodIndex: c.periodIndex }; }) });
    clash.cells.forEach(function (c) { markChanged(c.classKey); });
    save(); renderAll();
  }

  function openCardMenu(cls, c, bk, period, anchor) {
    closeMenus();
    var menu = el('div', 'card-menu');
    function item(label, fn) { var b = el('button', '', label); b.onclick = function () { closeMenus(); fn(); }; menu.appendChild(b); }
    item('Split into single days', function () {
      // Splitting keeps Mon's lecture; Tue/Wed (or Fri/Sat) become empty single days to fill.
      pushUndo();
      bk.days.slice(1).forEach(function (d) { clearCell(cls.classKey, d, period); });
      markChanged(cls.classKey); save(); renderAll();
    });
    item('Merge back into one card', function () {
      pushUndo();
      var first = getCell(cls.classKey, bk.days[0], period);
      if (first) bk.days.slice(1).forEach(function (d) { setCell(cls.classKey, d, period, first.subject, first.teacher); });
      markChanged(cls.classKey); save(); renderAll();
    });
    item('AI suggest teacher', function () { openCellEditor(cls, bk, period, bk.days[0], true); });
    item('AI suggest a lecture (empty slots)', function () { suggestEmptySlot(cls, bk, period); });
    item('Copy lecture', function () { window._copiedLecture = { subject: c.subject, teacher: c.teacher }; });
    item('Paste lecture here', function () {
      if (!window._copiedLecture) return;
      pushUndo();
      bk.days.forEach(function (d) { setCell(cls.classKey, d, period, window._copiedLecture.subject, window._copiedLecture.teacher); });
      addMaster(window._copiedLecture.subject, window._copiedLecture.teacher);
      markChanged(cls.classKey); save(); renderAll();
    });
    item('Clear lecture', function () {
      pushUndo();
      bk.days.forEach(function (d) { clearCell(cls.classKey, d, period); });
      markChanged(cls.classKey); save(); renderAll();
    });
    document.body.appendChild(menu);
    var r = anchor.getBoundingClientRect();
    menu.style.left = Math.min(r.left, window.innerWidth - 220) + 'px';
    menu.style.top = (r.bottom + 4) + 'px';
    openMenuFor = menu;
    setTimeout(function () { document.addEventListener('click', closeMenus, { once: true }); }, 0);
  }
  function closeMenus() { if (openMenuFor) { openMenuFor.remove(); openMenuFor = null; } }

  function suggestEmptySlot(cls, bk, period) {
    // Pick the subject/teacher pair most often taught by a free teacher at this time.
    var counts = {};
    (state.cells || []).forEach(function (c) {
      if (c.subject && c.teacher) { var k = c.subject + '|' + c.teacher; counts[k] = (counts[k] || 0) + 1; }
    });
    var best = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0];
    if (!best) { window.alert('No past lectures to suggest from yet.'); return; }
    var parts = best.split('|');
    if (!window.confirm('AI suggestion for ' + cls.classKey + ' ' + bk.label + ' Lecture ' + period + ':\n' + parts[0] + ' — ' + parts[1] + ' (taught ' + counts[best] + ' times before).\n\nUse this suggestion?')) return;
    pushUndo();
    bk.days.forEach(function (d) { setCell(cls.classKey, d, period, parts[0], parts[1]); });
    markChanged(cls.classKey); save(); renderAll();
  }

  function openClassOptions(cls, anchor) {
    closeMenus();
    var menu = el('div', 'card-menu');
    function item(label, fn) { var b = el('button', '', label); b.onclick = function () { closeMenus(); fn(); }; menu.appendChild(b); }
    item('Teachers & subjects in this class', function () { showTeachingIn(cls); });
    item('Publish this class', function () { openPublish([cls.classKey]); });
    item('Save as named draft', function () {
      var name = window.prompt('Name for this draft:', cls.classKey + ' draft');
      if (!name) return;
      saveVersion(cls, name, 'draft'); renderAll();
    });
    item('Mark as Exam Break', function () { setClassStatus(cls, 'ExamBreak'); });
    item('Mark as Completed (lectures ended)', function () {
      if (window.confirm(cls.classKey + ' will leave the board. Its lectures have ended. Continue?')) setClassStatus(cls, 'Completed');
    });
    item('Make Active again', function () { setClassStatus(cls, 'Active'); });
    item('Promote to next semester', function () {
      var m = cls.classKey.match(/(\d+)(st|nd|rd|th)/);
      if (!m) return;
      var n = parseInt(m[1], 10) + 1;
      var suf = n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th';
      var next = cls.classKey.replace(/\d+(st|nd|rd|th)/, n + suf);
      if (!window.confirm('Promote ' + cls.classKey + ' to ' + next + '?')) return;
      pushUndo();
      state.cells.forEach(function (c) { if (c.classKey === cls.classKey) c.classKey = next; });
      cls.classKey = next; _cellMap = null;
      save(); renderAll();
    });
    item('Delete this class', function () {
      if (cls.classKey === 'BS IT 4th Morning') { window.alert('The main attendance class cannot be deleted.'); return; }
      if (!window.confirm('Delete ' + cls.classKey + ' and all its lectures?')) return;
      state.cells = state.cells.filter(function (c) { return c.classKey !== cls.classKey; });
      state.classes = state.classes.filter(function (c) { return c.classKey !== cls.classKey; });
      _cellMap = null; save(); renderAll();
    });
    document.body.appendChild(menu);
    var r = anchor.getBoundingClientRect();
    menu.style.left = Math.min(r.left, window.innerWidth - 220) + 'px';
    menu.style.top = (r.bottom + 4) + 'px';
    openMenuFor = menu;
    setTimeout(function () { document.addEventListener('click', closeMenus, { once: true }); }, 0);
  }

  function setClassStatus(cls, status) {
    cls.classStatus = status;
    save(); renderAll();
  }

  function showTeachingIn(cls) {
    var map = {};
    (state.cells || []).forEach(function (c) {
      if (c.classKey !== cls.classKey || !c.teacher) return;
      map[c.teacher] = map[c.teacher] || {};
      map[c.teacher][c.subject] = (map[c.teacher][c.subject] || 0) + 1;
    });
    var html = '<h3>Teaching in ' + esc(cls.classKey) + '</h3>';
    Object.keys(map).sort().forEach(function (t) {
      html += '<p><strong>' + esc(t) + '</strong><br>' + Object.keys(map[t]).map(function (s) { return esc(s) + ' — ' + map[t][s] + ' lectures/week'; }).join('<br>') + '</p>';
    });
    if (!Object.keys(map).length) html += '<p class="muted">No lectures in this class yet.</p>';
    openDrawer('Teachers & subjects', html);
  }

  // A 3-day block is "split" when its days hold different lectures; then an
  // edit touches only the one day, otherwise it writes all 3 days.
  function blockDaysToWrite(e) {
    var vals = e.bk.days.map(function (d) { var c = getCell(e.cls.classKey, d, e.period); return c ? c.subject + '|' + c.teacher : ''; });
    var split = vals.some(function (v, i) { return i && v !== vals[0]; });
    return split ? [e.day] : e.bk.days;
  }

  // ---------- cell editor ----------
  function openCellEditor(cls, bk, period, day, showAi) {
    editingCell = { cls: cls, bk: bk, period: period, day: day };
    var c = getCell(cls.classKey, day, period);
    $('cellTitle').textContent = 'Lecture ' + period + ' — ' + bk.label;
    $('cellWhere').textContent = cls.classKey + ' · ' + bk.label + ' (Mon–Wed and Thu–Sat are 3-day blocks; editing writes all 3 days)';
    $('cellSubject').value = c ? c.subject : '';
    $('cellTeacher').value = c ? c.teacher : '';
    $('cellAiList').innerHTML = '';
    fillDatalists();
    $('cellModal').classList.remove('hidden');
    if (showAi) showAiSuggestions();
    $('cellSubject').focus();
  }
  function fillDatalists() {
    $('subjectList').innerHTML = state.subjects.map(function (s) { return '<option value="' + esc(s) + '">'; }).join('');
    $('teacherList').innerHTML = state.teachers.map(function (t) { return '<option value="' + esc(t) + '">'; }).join('');
  }
  function showAiSuggestions() {
    var e = editingCell; if (!e) return;
    var subject = $('cellSubject').value.trim();
    if (!subject) { $('cellAiList').innerHTML = '<p class="muted">Type a subject first, then ask for a suggestion.</p>'; return; }
    var list = suggestTeachers(subject, e.cls.classKey, e.day, e.period);
    if (!list.length) { $('cellAiList').innerHTML = '<p class="muted">No teacher has taught ' + esc(subject) + ' before.</p>'; return; }
    var html = '<h3>AI suggestions — from past timetables, free slots and workload</h3>';
    list.forEach(function (s, i) {
      html += '<p><button class="btn small" data-ai="' + i + '">Use</button> <strong>' + esc(s.teacher) + '</strong> — ' + esc(s.reason) + '</p>';
    });
    $('cellAiList').innerHTML = html;
    $('cellAiList').querySelectorAll('[data-ai]').forEach(function (b) {
      b.onclick = function () { $('cellTeacher').value = list[+b.dataset.ai].teacher; };
    });
  }

  // ---------- teacher board & sheet ----------
  function renderTeacherBoard() {
    var sel = $('teacherBoardSelect');
    var teachers = (state.teacherOrder && state.teacherOrder.length ? state.teacherOrder : state.teachers).slice();
    sel.innerHTML = teachers.map(function (t) { return '<option' + (t === teacherBoardTeacher ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join('');
    if (!teacherBoardTeacher) teacherBoardTeacher = teachers[0];
    var t = teacherBoardTeacher;
    var load = workloadByTeacher();
    $('teacherBoardLoad').textContent = t ? (t + ' — load ' + (load[t] || 0) + ' a week') : '';
    var host = $('teacherBoard'); host.innerHTML = '';
    if (!t) return;
    var table = el('table');
    var head = el('tr'); head.appendChild(el('th', '', 'Lecture'));
    DAYS.forEach(function (d) { head.appendChild(el('th', '', d)); });
    table.appendChild(head);
    for (var p = 1; p <= 6; p++) {
      var row = el('tr'); row.appendChild(el('th', '', 'Lecture ' + p));
      DAYS.forEach(function (d) {
        var td = el('td', '');
        var cells = (state.cells || []).filter(function (c) { return c.teacher === t && c.day === d && c.periodIndex === p; });
        if (!cells.length) td.textContent = 'Free';
        else td.innerHTML = cells.map(function (c) { return esc(c.subject) + '<br><span class="muted">' + esc(c.classKey) + '</span>'; }).join('<br>');
        row.appendChild(td);
      });
      table.appendChild(row);
    }
    host.appendChild(table);
  }

  function teacherSheetTeachers() {
    var all = (state.teacherOrder && state.teacherOrder.length ? state.teacherOrder : state.teachers).slice();
    return sheetTeachers ? all.filter(function (t) { return sheetTeachers.indexOf(t) !== -1; }) : all;
  }
  function sheetSlot(teacher, blockLabel, period) {
    return (state.teacherSheetSlots || []).find(function (s) { return s.teacher === teacher && s.block === blockLabel && s.periodIndex === period; });
  }
  function renderTeacherSheet() {
    var teachers = teacherSheetTeachers();
    $('teacherSheetCount').textContent = teachers.length + ' of ' + state.teachers.length + ' selected';
    var host = $('teacherSheet'); host.innerHTML = '';
    var table = el('table');
    var head = el('tr');
    head.appendChild(el('th', '', 'Teacher'));
    BLOCKS.forEach(function (bk) { for (var p = 1; p <= 6; p++) head.appendChild(el('th', '', bk.label + ' · L' + p)); });
    table.appendChild(head);
    teachers.forEach(function (t) {
      var row = el('tr');
      row.appendChild(el('th', '', t));
      BLOCKS.forEach(function (bk) {
        for (var p = 1; p <= 6; p++) {
          var td = el('td', '');
          td.appendChild(renderSheetBox(t, bk, p));
          row.appendChild(td);
        }
      });
      table.appendChild(row);
    });
    host.appendChild(table);
    // Picker
    var picker = $('teacherPicker');
    picker.innerHTML = '';
    state.teachers.forEach(function (t) {
      var lab = el('label', '', '');
      var cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = teachers.indexOf(t) !== -1;
      cb.onchange = function () {
        if (!sheetTeachers) sheetTeachers = teachers.slice();
        if (cb.checked && sheetTeachers.indexOf(t) === -1) sheetTeachers.push(t);
        if (!cb.checked) sheetTeachers = sheetTeachers.filter(function (x) { return x !== t; });
        renderTeacherSheet();
      };
      lab.appendChild(cb); lab.appendChild(document.createTextNode(' ' + t));
      picker.appendChild(lab); picker.appendChild(document.createTextNode(' '));
    });
    var allBtn = el('button', 'btn small', 'Select all');
    allBtn.onclick = function () { sheetTeachers = null; renderTeacherSheet(); };
    picker.appendChild(allBtn);
  }

  function renderSheetBox(teacher, bk, period) {
    var box = el('div', 'sheet-box');
    // BS lecture from the timetable (read-only) takes the box first.
    var bs = null;
    bk.days.forEach(function (d) {
      var c = (state.cells || []).find(function (x) { return x.teacher === teacher && x.day === d && x.periodIndex === period && x.subject; });
      if (c && !bs) bs = c;
    });
    if (bs) { box.appendChild(el('div', 'plain-text', bs.subject + '\n' + bs.classKey)); return box; }
    var slot = sheetSlot(teacher, bk.label, period);
    if (!slot) {
      // Empty box: blank until clicked — the dropdown appears only on click.
      box.appendChild(el('div', 'plain-text muted', 'Click to add'));
      box.style.cursor = 'pointer';
      box.onclick = function () { showSheetDropdown(box, teacher, bk, period, null); };
      return box;
    }
    var label = slot.kind === 'DIT' ? (slot.subject || 'DIT') + ' DIT' : slot.kind;
    if (slot.section) label += ' (Sec. ' + slot.section + ')';
    var txt = el('div', 'plain-text', label);
    txt.style.cursor = 'pointer';
    txt.title = 'Click to change';
    txt.onclick = function () { showSheetDropdown(box, teacher, bk, period, slot); };
    box.appendChild(txt);
    return box;
  }

  function showSheetDropdown(box, teacher, bk, period, existing) {
    box.innerHTML = '';
    var kindSel = document.createElement('select');
    ['', '1st Year', '2nd Year', 'DIT'].forEach(function (k) {
      var o = document.createElement('option'); o.value = k; o.textContent = k || 'Choose…'; if (existing && existing.kind === k) o.selected = true;
      kindSel.appendChild(o);
    });
    var subjSel = document.createElement('select');
    subjSel.classList.add('hidden');
    var subjLabel = el('div', 'muted', 'Subject (DIT only)');
    state.subjects.forEach(function (s) {
      var o = document.createElement('option'); o.value = s; o.textContent = s; if (existing && existing.subject === s) o.selected = true;
      subjSel.appendChild(o);
    });
    var sectionInput = document.createElement('input');
    sectionInput.type = 'text'; sectionInput.placeholder = 'Section (optional, e.g. A)';
    if (existing && existing.section) sectionInput.value = existing.section;
    function refreshKind() {
      var show = kindSel.value === 'DIT';
      subjSel.classList.toggle('hidden', !show);
      subjLabel.classList.toggle('hidden', !show);
    }
    kindSel.onchange = refreshKind; refreshKind();
    var doneBtn = el('button', 'btn small primary', 'Done');
    var clearBtn = el('button', 'btn small', 'Clear');
    doneBtn.onclick = function () {
      var kind = kindSel.value;
      if (!kind) { removeSheetSlot(teacher, bk, period); return; }
      var subject = kind === 'DIT' ? subjSel.value : '';
      var section = sectionInput.value.trim();
      saveSheetSlot(teacher, bk, period, kind, subject, section);
    };
    clearBtn.onclick = function () { removeSheetSlot(teacher, bk, period); };
    box.appendChild(kindSel); box.appendChild(subjLabel); box.appendChild(subjSel);
    var secRow = el('div', 'section-row'); secRow.appendChild(sectionInput);
    box.appendChild(secRow);
    var btnRow = el('div', 'section-row'); btnRow.appendChild(doneBtn); btnRow.appendChild(clearBtn);
    box.appendChild(btnRow);
    kindSel.focus();
  }

  function saveSheetSlot(teacher, bk, period, kind, subject, section) {
    // The lecture runs all 6 days: the other 3-day block at the same time fills automatically.
    var other = BLOCKS.find(function (b) { return b.label !== bk.label; });
    [bk, other].forEach(function (b) {
      var existing = sheetSlot(teacher, b.label, period);
      if (existing) { existing.kind = kind; existing.subject = subject; existing.section = section; }
      else state.teacherSheetSlots.push({ id: Date.now() + Math.random(), teacher: teacher, block: b.label, periodIndex: period, kind: kind, subject: subject, section: section });
    });
    save(); renderTeacherSheet();
  }
  function removeSheetSlot(teacher, bk, period) {
    // Clearing one block clears both — it is the same 6-day lecture.
    var other = BLOCKS.find(function (b) { return b.label !== bk.label; });
    state.teacherSheetSlots = state.teacherSheetSlots.filter(function (s) {
      return !(s.teacher === teacher && s.periodIndex === period && (s.block === bk.label || s.block === other.label));
    });
    save(); renderTeacherSheet();
  }

  // ---------- versions & publish ----------
  function nextVersionNo() {
    var today = new Date();
    var key = today.getFullYear() + '-' + (today.getMonth() + 1) + '-' + today.getDate();
    var count = ((state.publishCountByDate || {})[key] || 0) + 1;
    state.publishCountByDate[key] = count;
    var d = today.getDate(), m = today.getMonth() + 1, y = String(today.getFullYear()).slice(2);
    return 'v' + String(count).padStart(2, '0') + '-' + d + '.' + m + '.' + y;
  }
  function changedClasses() {
    return (state.classes || []).filter(function (c) { return c.status === 'changed' || c.status === 'draft'; });
  }
  function updatePublishButton() {
    var btn = $('publishBtn');
    var changed = changedClasses().filter(function (c) { return c.classStatus !== 'Completed'; });
    var anyLive = (state.classes || []).some(function (c) { return c.status === 'published' || c.status === 'changed'; });
    if (!changed.length) { btn.textContent = 'No changes to publish'; btn.disabled = true; }
    else { btn.disabled = false; btn.textContent = anyLive ? 'Publish changes' : 'Publish timetable'; }
    // 24-hour correction window countdown
    var latest = null;
    (state.classes || []).forEach(function (c) { if (c.publishedAt && (!latest || c.publishedAt > latest)) latest = c.publishedAt; });
    if (latest) {
      var left = new Date(latest).getTime() + 24 * 3600 * 1000 - Date.now();
      if (left > 0) $('statusRight').textContent = 'Correction window: ' + Math.floor(left / 3600000) + 'h ' + Math.floor((left % 3600000) / 60000) + 'm left';
      else $('statusRight').textContent = '';
    }
    // Draft banner
    var banner = $('draftBanner');
    var draft = changedClasses().find(function (c) { return c.status === 'changed'; });
    if (draft) {
      banner.classList.remove('hidden');
      banner.innerHTML = '';
      banner.appendChild(document.createTextNode(draft.classKey + ' has unpublished changes (last saved ' + new Date(draft.draftUpdatedAt || Date.now()).toLocaleString() + '). The published timetable is still live. '));
      var cont = el('button', 'btn small', 'Continue editing');
      cont.onclick = function () { dept = draft.department; renderAll(); };
      banner.appendChild(cont);
    } else banner.classList.add('hidden');
  }
  function saveVersion(cls, name, kind) {
    var cells = (state.cells || []).filter(function (c) { return c.classKey === cls.classKey; }).map(function (c) { return { day: c.day, periodIndex: c.periodIndex, subject: c.subject, teacher: c.teacher, level: c.level }; });
    var v = { id: Date.now() + Math.floor(Math.random() * 1000), classKey: cls.classKey, versionNo: '', kind: kind, name: name, createdAt: new Date().toISOString(), createdBy: 'Muhammad Faisal Zia (Super Admin)', effectiveFrom: cls.effectiveFrom || '', cells: cells };
    state.versions.push(v);
    return v;
  }
  function openPublish(classKeys) {
    var keys = classKeys || changedClasses().map(function (c) { return c.classKey; });
    keys = keys.filter(function (k) { var c = classByKey(k); return c && c.classStatus !== 'Completed'; });
    if (!keys.length) { window.alert('Nothing to publish.'); return; }
    var changedCount = 0;
    keys.forEach(function (k) { changedCount += (state.cells || []).filter(function (c) { return c.classKey === k; }).length; });
    $('publishSummary').innerHTML =
      '<p><strong>' + keys.length + ' class' + (keys.length > 1 ? 'es' : '') + '</strong> will go live: ' + keys.map(esc).join(', ') + '.</p>' +
      '<p>Everyone will see the new timetable. The previous live version stays in History as Superseded.</p>' +
      '<p class="muted">' + changedCount + ' lectures in the classes being published.</p>';
    $('publishValidFrom').value = new Date().toISOString().slice(0, 10);
    $('publishModal').classList.remove('hidden');
    $('publishConfirm').onclick = function () {
      var versionNo = nextVersionNo();
      var validFrom = $('publishValidFrom').value || new Date().toISOString().slice(0, 10);
      var notify = $('publishNotify').checked;
      keys.forEach(function (k) {
        var cls = classByKey(k); if (!cls) return;
        var v = saveVersion(cls, 'Version ' + versionNo, 'published');
        v.versionNo = versionNo; v.effectiveFrom = validFrom;
        cls.status = 'published'; cls.liveVersionId = v.id; cls.publishedVersionNo = versionNo;
        cls.publishedAt = new Date().toISOString(); cls.effectiveFrom = validFrom;
        cls.publishedBy = 'Muhammad Faisal Zia (Super Admin)';
        (state.versions || []).forEach(function (old) {
          if (old.classKey === k && old.kind === 'published' && old.id !== v.id) old.kind = 'superseded';
        });
      });
      save(true); renderAll();
      $('publishModal').classList.add('hidden');
      window.alert('Version ' + versionNo + ' is now live.' + (notify ? '\nTeachers of ' + dept + ' will be notified.' : ''));
    };
  }
  function renderVersions() {
    var host = $('versionsList'); host.innerHTML = '';
    var list = (state.versions || []).slice().sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });
    if (!list.length) { host.appendChild(el('p', 'muted', 'No versions yet. Publish a timetable to create the first version.')); return; }
    list.forEach(function (v) {
      var row = el('div', 'version-row');
      var badge = v.kind === 'published' ? 'Live' : v.kind === 'superseded' ? 'Superseded' : 'Draft';
      row.innerHTML = '<strong>' + esc(v.name || ('Version ' + (v.versionNo || ''))) + '</strong> ' +
        '<span class="tag ' + (v.kind === 'published' ? 'live' : 'draft') + '">' + badge + '</span><br>' +
        '<span class="muted">' + esc(v.classKey) + ' · ' + new Date(v.createdAt).toLocaleString() + ' · by ' + esc(v.createdBy || '') +
        (v.effectiveFrom ? ' · Valid from ' + esc(v.effectiveFrom) : '') + ' · ' + v.cells.length + ' lectures</span>';
      var actions = el('div', 'modal-actions');
      var viewBtn = el('button', 'btn small', 'View (read-only)');
      viewBtn.onclick = function () {
        var html = '<h3>' + esc(v.name || v.versionNo) + ' — ' + esc(v.classKey) + '</h3><p class="muted">Read-only preview. This is not the live version.</p>';
        v.cells.forEach(function (c) { html += '<p>' + esc(c.day) + ' Lecture ' + c.periodIndex + ': ' + esc(c.subject || '—') + ' — ' + esc(c.teacher || 'no teacher') + '</p>'; });
        openDrawer('Version preview', html);
      };
      var restoreBtn = el('button', 'btn small', 'Restore as new draft');
      restoreBtn.onclick = function () {
        if (!window.confirm('Restore ' + (v.versionNo || v.name) + ' as a new draft? History is not changed and nothing goes live.')) return;
        pushUndo();
        state.cells = state.cells.filter(function (c) { return c.classKey !== v.classKey; });
        v.cells.forEach(function (c) { state.cells.push({ classKey: v.classKey, day: c.day, periodIndex: c.periodIndex, subject: c.subject, teacher: c.teacher, level: c.level || 'BS' }); });
        _cellMap = null;
        var cls = classByKey(v.classKey); if (cls) { cls.status = cls.liveVersionId ? 'changed' : 'draft'; }
        save(); renderAll();
      };
      actions.appendChild(viewBtn); actions.appendChild(restoreBtn);
      row.appendChild(actions);
      host.appendChild(row);
    });
  }

  // ---------- checks / workload drawer ----------
  function openDrawer(title, html) {
    $('drawerTitle').textContent = title;
    $('drawerBody').innerHTML = html;
    $('drawer').classList.remove('hidden');
  }
  function showChecks() {
    var clashes = computeClashes();
    var noTeacher = (state.cells || []).filter(function (c) { return c.subject && !c.teacher; });
    var html = '<p><strong>' + clashes.length + ' clash' + (clashes.length === 1 ? '' : 'es') + ' to fix</strong> · ' + noTeacher.length + ' lectures with no teacher</p>';
    clashes.forEach(function (cl) {
      html += '<div class="check-row"><strong>Clash — ' + esc(cl.cells[0].subject) + ' · ' + esc(cl.teacher) + '</strong><br>' +
        '<span class="muted">' + cl.cells.map(function (c) { return esc(c.classKey) + ' ' + c.day + ' L' + c.periodIndex; }).join(', ') + '</span><br>' +
        '<button class="btn small" data-merge="' + cl.cells.map(function (c) { return c.classKey + '|' + c.day + '|' + c.periodIndex; }).join(';') + '">Merge these classes</button> ' +
        '<button class="btn small" data-fix="' + esc(cl.teacher) + '">AI suggest fix</button></div>';
    });
    noTeacher.forEach(function (c) {
      html += '<div class="check-row">No teacher: ' + esc(c.subject) + ' — ' + esc(c.classKey) + ' ' + c.day + ' Lecture ' + c.periodIndex + '</div>';
    });
    if (!clashes.length && !noTeacher.length) html += '<p>Nothing to fix.</p>';
    openDrawer('Checks', html);
    $('drawerBody').querySelectorAll('[data-merge]').forEach(function (b) {
      b.onclick = function () {
        var cells = b.dataset.merge.split(';').map(function (s) { var p = s.split('|'); return { classKey: p[0], day: p[1], periodIndex: +p[2] }; });
        var clash = { teacher: '', cells: cells };
        mergeClash(clash);
      };
    });
    $('drawerBody').querySelectorAll('[data-fix]').forEach(function (b) {
      b.onclick = function () {
        var teacher = b.dataset.fix;
        var free = [];
        for (var p = 1; p <= 6; p++) {
          var busy = (state.cells || []).some(function (c) { return c.teacher === teacher && c.periodIndex === p; });
          if (!busy) free.push(p);
        }
        window.alert('AI suggestion for ' + teacher + ':\n1. Merge the classes (one teacher, two classes at the same time).\n2. Move one lecture to a free slot' + (free.length ? ' — Lecture ' + free.join(', ') + ' is free' : '') + '.\n3. Give the lecture to another teacher who taught the subject before.\n\nChoose Merge in Checks to apply option 1.');
      };
    });
  }
  function showWorkload() {
    var load = workloadByTeacher();
    var avg = 0, n = 0;
    Object.keys(load).forEach(function (t) { avg += load[t]; n++; });
    avg = n ? (avg / n).toFixed(1) : 0;
    var html = '<p>Average load: <strong>' + avg + '</strong> a week · BS lecture = ' + (state.workloadBS || 1.5) + ', Inter/DIT lecture = ' + (state.workloadOther || 1) + '</p>';
    Object.keys(load).sort(function (a, b) { return load[b] - load[a]; }).forEach(function (t) {
      var pct = Math.min(100, Math.round(load[t] / 30 * 100));
      html += '<div class="check-row"><strong>' + esc(t) + '</strong> — ' + load[t] + '<div class="workload-bar"><div style="width:' + pct + '%"></div></div></div>';
    });
    openDrawer('Workload', html);
  }

  // ---------- Excel import ----------
  async function importExcel() {
    var res = await window.timetableAPI.parseExcelFile();
    if (res.canceled) return;
    if (res.error) { window.alert('Could not read that file: ' + res.error); return; }
    pendingImport = res.sheets;
    var s = res.sheets;
    $('importSummary').innerHTML = '<p><strong>' + esc(res.fileName) + '</strong>' + (s.fileDate ? ' · dated ' + esc(s.fileDate) : '') +
      '<br>' + s.classes.length + ' classes · ' + s.cells.length + ' lectures read.</p>';
    $('importWarnings').innerHTML = s.warnings.length ? '<h3>No-teacher warnings (' + s.warnings.length + ')</h3><p class="muted">' + s.warnings.map(esc).join('<br>') + '</p>' : '';
    $('importIssues').innerHTML = s.issues.length ? '<h3>Rows not understood (' + s.issues.length + ')</h3><p class="muted">' + s.issues.map(esc).join('<br>') + '</p>' : '';
    $('importClasses').innerHTML = s.classes.map(function (c) {
      var count = s.cells.filter(function (x) { return x.classKey === c.classKey; }).length;
      return '<p><label><input type="checkbox" checked data-import-class="' + esc(c.classKey) + '"> <strong>' + esc(c.classKey) + '</strong> · Session ' + esc(c.session) + ' · ' + count + ' lectures</label></p>';
    }).join('') || '<p class="muted">No classes found in this file.</p>';
    $('importModal').classList.remove('hidden');
  }
  function confirmImport() {
    var s = pendingImport; if (!s) return;
    var chosen = Array.prototype.slice.call(document.querySelectorAll('[data-import-class]:checked')).map(function (cb) { return cb.dataset.importClass; });
    pushUndo();
    var addedClasses = 0, addedLectures = 0;
    s.classes.forEach(function (pc) {
      if (chosen.indexOf(pc.classKey) === -1) return;
      var existing = classByKey(pc.classKey);
      if (!existing) {
        state.classes.push({ classKey: pc.classKey, department: pc.department, session: pc.session, shift: 'Morning', classStatus: 'Active', status: 'draft', effectiveFrom: pc.effectiveFrom || new Date().toISOString().slice(0, 10), liveVersionId: null, publishedVersionNo: null });
        addedClasses++;
      }
      s.cells.forEach(function (c) {
        if (c.classKey !== pc.classKey) return;
        if (!getCell(c.classKey, c.day, c.periodIndex)) { // fill empty slots only — never overwrite saved lectures
          setCell(c.classKey, c.day, c.periodIndex, c.subject, c.teacher);
          addedLectures++;
        }
        addMaster(c.subject, c.teacher);
      });
      markChanged(pc.classKey);
    });
    save(true); renderAll();
    $('importModal').classList.add('hidden');
    window.alert('Imported as draft: ' + addedClasses + ' new class(es), ' + addedLectures + ' lectures added. Review the board, then publish when ready. The live timetable was not changed.');
  }

  // ---------- print ----------
  function doPrint() {
    // Print the current view: board, teacher board or teacher sheet.
    window.print();
  }

  // ---------- views / render all ----------
  function renderAll() {
    document.querySelectorAll('.view').forEach(function (v) { v.classList.add('hidden'); });
    $('view-' + view).classList.remove('hidden');
    document.querySelectorAll('.view-btn').forEach(function (b) { b.classList.toggle('active', b.dataset.view === view); });
    $('deptCS').classList.toggle('active', dept === 'CS');
    $('deptIT').classList.toggle('active', dept === 'IT');
    if (view === 'board') renderBoard();
    if (view === 'teacher-board') renderTeacherBoard();
    if (view === 'teacher-sheet') renderTeacherSheet();
    if (view === 'versions') renderVersions();
    var clashes = computeClashes();
    $('checksCount').textContent = clashes.length;
    $('checksCount').classList.toggle('ok', clashes.length === 0);
    updatePublishButton();
  }

  function setSyncStatus(text, online) {
    var s = $('syncStatus');
    s.textContent = '● ' + text;
    s.classList.toggle('online', !!online);
    s.classList.toggle('offline', !online);
  }

  async function init() {
    state = await window.timetableAPI.loadData();
    _cellMap = null;
    var rawCfg = await window.timetableAPI.getFirebaseConfig();
    firebaseCfg = (rawCfg && rawCfg.configured) ? rawCfg : null;
    if (window.FirebaseSync) {
      await window.FirebaseSync.init(firebaseCfg, setSyncStatus);
      if (window.FirebaseSync.isReady()) {
        // First sync: pull newer cloud copy if it exists, else push local.
        var result = await window.FirebaseSync.sync(state, function (remote) {
          state = remote; _cellMap = null; save(true);
        });
        if (result === 'pulled') window.alert('A newer timetable was found in Firebase and loaded.');
      }
    } else setSyncStatus('Working offline — Firebase not connected', false);
    $('statusLeft').textContent = 'Local data: ' + (await window.timetableAPI.dataPath()) + ' · Super Admin ' + SUPER_ADMIN;

    // Events
    $('deptCS').onclick = function () { dept = 'CS'; renderAll(); };
    $('deptIT').onclick = function () { dept = 'IT'; renderAll(); };
    document.querySelectorAll('.view-btn').forEach(function (b) { b.onclick = function () { view = b.dataset.view; renderAll(); }; });
    document.querySelectorAll('input[name="classFilter"]').forEach(function (r) { r.onchange = function () { classFilter = r.value; renderAll(); }; });
    $('publishBtn').onclick = function () { openPublish(); };
    $('publishCancel').onclick = function () { $('publishModal').classList.add('hidden'); };
    $('importBtn').onclick = importExcel;
    $('importCancel').onclick = function () { $('importModal').classList.add('hidden'); };
    $('importConfirm').onclick = confirmImport;
    $('checksBtn').onclick = showChecks;
    $('workloadBtn').onclick = showWorkload;
    $('printBtn').onclick = doPrint;
    $('drawerClose').onclick = function () { $('drawer').classList.add('hidden'); };
    $('addClassBtn').onclick = function () {
      var name = window.prompt('New class name (e.g. BS CS 2nd Morning):');
      if (!name) return;
      if (classByKey(name)) { window.alert('That class already exists.'); return; }
      state.classes.push({ classKey: name, department: dept, session: '', shift: 'Morning', classStatus: 'Active', status: 'draft', effectiveFrom: new Date().toISOString().slice(0, 10), liveVersionId: null, publishedVersionNo: null });
      save(); renderAll();
    };
    $('chooseTeachersBtn').onclick = function () { $('teacherPicker').classList.toggle('hidden'); };
    $('teacherBoardSelect').onchange = function (e) { teacherBoardTeacher = e.target.value; renderTeacherBoard(); };
    $('cellSave').onclick = function () {
      var e = editingCell; if (!e) return;
      var subject = $('cellSubject').value.trim(), teacher = $('cellTeacher').value.trim();
      pushUndo();
      var days = blockDaysToWrite(e);
      if (!subject && !teacher) days.forEach(function (d) { clearCell(e.cls.classKey, d, e.period); });
      else days.forEach(function (d) { setCell(e.cls.classKey, d, e.period, subject, teacher); });
      addMaster(subject, teacher);
      markChanged(e.cls.classKey);
      $('cellModal').classList.add('hidden');
      save(); renderAll();
    };
    $('cellCancel').onclick = function () { $('cellModal').classList.add('hidden'); };
    $('cellClear').onclick = function () {
      var e = editingCell; if (!e) return;
      pushUndo();
      blockDaysToWrite(e).forEach(function (d) { clearCell(e.cls.classKey, d, e.period); });
      markChanged(e.cls.classKey);
      $('cellModal').classList.add('hidden');
      save(); renderAll();
    };
    $('cellAiBtn').onclick = showAiSuggestions;
    $('settingsBtn').onclick = function () {
      $('setBsRate').value = state.workloadBS || 1.5;
      $('setOtherRate').value = state.workloadOther || 1;
      var t = state.timings || {};
      $('setSeason').value = t.season || 'winter';
      $('setSummerStart').value = (t.summer || {}).start || '08:30';
      $('setSummerMin').value = (t.summer || {}).minutes || 45;
      $('setWinterStart').value = (t.winter || {}).start || '08:30';
      $('setWinterMin').value = (t.winter || {}).minutes || 45;
      $('setFridayStart').value = (t.friday || {}).start || '08:30';
      $('setFridayMin').value = (t.friday || {}).minutes || 30;
      $('setProjectId').value = (firebaseCfg && firebaseCfg.projectId) || '';
      $('setApiKey').value = (firebaseCfg && firebaseCfg.apiKey) || '';
      $('setAuthDomain').value = (firebaseCfg && firebaseCfg.authDomain) || '';
      $('setAppId').value = (firebaseCfg && firebaseCfg.appId) || '';
      $('settingsModal').classList.remove('hidden');
    };
    $('settingsCancel').onclick = function () { $('settingsModal').classList.add('hidden'); };
    $('settingsSave').onclick = async function () {
      state.workloadBS = parseFloat($('setBsRate').value) || 1.5;
      state.workloadOther = parseFloat($('setOtherRate').value) || 1;
      state.timings = {
        season: $('setSeason').value,
        summer: { start: $('setSummerStart').value, minutes: +$('setSummerMin').value || 45, lectures: 6 },
        winter: { start: $('setWinterStart').value, minutes: +$('setWinterMin').value || 45, lectures: 6 },
        friday: { start: $('setFridayStart').value, minutes: +$('setFridayMin').value || 30, lectures: 6 },
      };
      var projectId = $('setProjectId').value.trim();
      if (projectId) {
        firebaseCfg = { projectId: projectId, apiKey: $('setApiKey').value.trim(), authDomain: $('setAuthDomain').value.trim() || (projectId + '.firebaseapp.com'), appId: $('setAppId').value.trim(), messagingSenderId: '', storageBucket: projectId + '.firebasestorage.app' };
        await window.timetableAPI.saveFirebaseConfig(firebaseCfg);
        if (window.FirebaseSync) await window.FirebaseSync.init(firebaseCfg, setSyncStatus);
      } else {
        firebaseCfg = null;
        setSyncStatus('Working offline — Firebase not connected', false);
      }
      $('settingsModal').classList.add('hidden');
      save(); renderAll();
    };
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        var prev = undoStack.pop();
        if (prev) { state.cells = JSON.parse(prev); _cellMap = null; save(); renderAll(); }
      }
      if (e.key === 'Escape') { closeMenus(); $('drawer').classList.add('hidden'); }
    });
    if (window.timetableAPI.onMenu) {
      window.timetableAPI.onMenu('menu:import-excel', importExcel);
      window.timetableAPI.onMenu('menu:view', function (v) { view = v; renderAll(); });
      window.timetableAPI.onMenu('menu:reload', function () { location.reload(); });
    }
    renderAll();
    console.info('[timetable] ready — ' + state.classes.length + ' classes, ' + state.cells.length + ' lectures, Firebase: ' + (firebaseCfg ? firebaseCfg.projectId : 'not connected (offline)'));
  }

  document.addEventListener('DOMContentLoaded', init);
})();
