// Live Classes + horizontal day timeline.
(function () {
  const DATA_URL = 'data/routine_data.json';
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MIN_PER_HOUR = 60;
  const MIN_PX_PER_MINUTE = 2; // 120px per hour by default
  const LANE_HEIGHT = 44;
  const TICK_HEIGHT = 28;

  const SEM_COLORS = {
    '1': { bg: 'rgba(96,165,250,.16)', border: 'rgba(96,165,250,.45)', text: '#93c5fd' },
    '2': { bg: 'rgba(52,211,153,.16)', border: 'rgba(52,211,153,.45)', text: '#6ee7b7' },
    '3': { bg: 'rgba(251,191,36,.16)', border: 'rgba(251,191,36,.45)', text: '#fcd34d' },
    '4': { bg: 'rgba(244,114,182,.16)', border: 'rgba(244,114,182,.45)', text: '#f9a8d4' },
    '5': { bg: 'rgba(34,211,238,.16)', border: 'rgba(34,211,238,.45)', text: '#67e8f9' },
    '6': { bg: 'rgba(251,146,60,.16)', border: 'rgba(251,146,60,.45)', text: '#fdba74' },
    '7': { bg: 'rgba(167,139,250,.16)', border: 'rgba(167,139,250,.45)', text: '#c4b5fd' },
    '8': { bg: 'rgba(248,113,113,.16)', border: 'rgba(248,113,113,.45)', text: '#fca5a5' }
  };

  let data = null;
  let selectedDate = startOfDay(new Date());
  let selectedMinutes = nowMinutes();
  let followNow = true;
  let selectedSemester = '';
  let selectedSection = '';

  let dayClasses = [];
  let visibleClasses = [];
  let chartStart = 8 * 60;
  let chartEnd = 18 * 60;
  let timelineScale = MIN_PX_PER_MINUTE;
  let laneCount = 0;
  let renderedBars = [];
  let dragPointerId = null;
  let dragStartX = 0;
  let dragStartScrollLeft = 0;
  let dragMoved = false;
  let suppressClickUntil = 0;
  let lastClockMinute = -1;

  const $ = (id) => document.getElementById(id);

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  function startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  function nowMinutes() {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  }

  function dateKey(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }

  function isToday(date) {
    return dateKey(date) === dateKey(new Date());
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    ));
  }

  function parseTime(text) {
    const match = String(text || '').trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (!match) return null;
    let hours = parseInt(match[1], 10) % 12;
    if (match[3].toUpperCase() === 'PM') hours += 12;
    return hours * 60 + parseInt(match[2], 10);
  }

  function parseRange(text) {
    const parts = String(text || '').split(/\s*[-\u2013\u2014]\s*/);
    if (parts.length < 2) return { start: null, end: null };
    return { start: parseTime(parts[0]), end: parseTime(parts[1]) };
  }

  function formatTime(minutes) {
    let value = Math.max(0, Math.round(minutes));
    let hours = Math.floor(value / 60);
    const mins = value % 60;
    const suffix = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    return hours + ':' + pad(mins) + ' ' + suffix;
  }

  function formatDate(date) {
    return date.toLocaleDateString('en-US', {
      weekday: 'long', month: 'short', day: 'numeric', year: 'numeric'
    });
  }

  function colorFor(semester) {
    return SEM_COLORS[semester] || { bg: 'rgba(148,163,184,.14)', border: 'rgba(148,163,184,.4)', text: '#cbd5e1' };
  }

  function semesterOf(section) {
    const map = data && data.sections_by_semester;
    if (map) {
      const entries = Object.entries(map);
      for (let i = 0; i < entries.length; i++) {
        if ((entries[i][1] || []).includes(section)) return entries[i][0];
      }
    }
    const match = String(section).match(/\d+/);
    return match ? match[0] : '';
  }

  function getException(date) {
    return data && data.exceptions ? (data.exceptions[dateKey(date)] || null) : null;
  }

  function populateSemesters() {
    const select = $('semester-select');
    const semesters = (data && data.semesters) || [];
    select.innerHTML = '<option value="">All semesters</option>' + semesters.map((sem) =>
      '<option value="' + escapeHtml(sem) + '">Semester ' + escapeHtml(sem) + '</option>'
    ).join('');
  }

  function sectionList() {
    if (!data) return [];
    if (selectedSemester) {
      return ((data.sections_by_semester || {})[selectedSemester] || []).slice();
    }
    const all = data.sections || Object.keys(data.weekly_routine || {});
    return all.slice().sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  function populateSections() {
    const select = $('section-select');
    const list = sectionList();
    select.innerHTML = '<option value="">All sections</option>' + list.map((section) =>
      '<option value="' + escapeHtml(section) + '">Section ' + escapeHtml(section) + '</option>'
    ).join('');
    if (selectedSection && !list.includes(selectedSection)) selectedSection = '';
    select.value = selectedSection;
  }

  function buildDayClasses() {
    dayClasses = [];
    if (!data) return;
    if (getException(selectedDate)) return;

    const day = DAYS[selectedDate.getDay()];
    const weekly = data.weekly_routine || {};

    Object.keys(weekly).forEach((section) => {
      const slots = (weekly[section] || {})[day] || [];
      if (!Array.isArray(slots)) return;
      const semester = semesterOf(section);

      slots.forEach((slot) => {
        const range = parseRange(slot.time);
        if (range.start == null || range.end == null || range.end <= range.start) return;

        const subject = String(slot.subject || '').trim();
        dayClasses.push({
          section: section,
          semester: semester,
          subject: subject,
          course: typeof courseName === 'function' ? courseName(subject) : '',
          teacher: String(slot.teacher || '').trim(),
          room: String(slot.room || '').trim(),
          time: String(slot.time || '').trim(),
          start: range.start,
          end: range.end,
          lane: 0
        });
      });
    });
  }

  function applyFilters() {
    visibleClasses = dayClasses.filter((item) => (
      (!selectedSemester || item.semester === selectedSemester) &&
      (!selectedSection || item.section === selectedSection)
    ));
  }

  function computeChartRange() {
    let minStart = 8 * 60;
    let maxEnd = 18 * 60;

    visibleClasses.forEach((item) => {
      minStart = Math.min(minStart, item.start);
      maxEnd = Math.max(maxEnd, item.end);
    });

    if (isToday(selectedDate)) {
      const current = nowMinutes();
      minStart = Math.min(minStart, current);
      maxEnd = Math.max(maxEnd, current);
    }

    chartStart = Math.floor(minStart / MIN_PER_HOUR) * MIN_PER_HOUR;
    chartEnd = Math.ceil(maxEnd / MIN_PER_HOUR) * MIN_PER_HOUR;
    if (chartEnd - chartStart < 180) chartEnd = chartStart + 180;
    selectedMinutes = Math.max(chartStart, Math.min(chartEnd, selectedMinutes));
  }

  function renderHolidayBanner() {
    const banner = $('holiday-banner');
    const exception = getException(selectedDate);
    if (!exception) {
      banner.classList.add('hidden');
      banner.textContent = '';
      return;
    }
    const label = exception.type === 'exam' ? 'Exam day' : 'Holiday';
    banner.classList.remove('hidden');
    banner.textContent = label + ': ' + (exception.name || 'No classes scheduled') + ' — classes are suspended for this date.';
  }

  function renderTimeline() {
    const inner = $('timeline-inner');
    const ticks = $('timeline-ticks');
    const lanes = $('timeline-lanes');
    const scroll = $('timeline-scroll');

    const totalMinutes = Math.max(1, chartEnd - chartStart);
    const containerWidth = scroll.clientWidth || 800;
    timelineScale = Math.max(MIN_PX_PER_MINUTE, containerWidth / totalMinutes);
    const totalWidth = totalMinutes * timelineScale;

    inner.style.width = totalWidth + 'px';

    // Pack overlapping classes into separate horizontal tracks.
    const sorted = visibleClasses.slice().sort((a, b) =>
      a.start - b.start || a.end - b.end || a.section.localeCompare(b.section)
    );
    const laneEnds = [];
    sorted.forEach((item) => {
      let lane = laneEnds.findIndex((end) => item.start >= end);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(item.end);
      } else {
        laneEnds[lane] = item.end;
      }
      item.lane = lane;
    });
    laneCount = laneEnds.length;

    const contentHeight = TICK_HEIGHT + Math.max(laneCount, 1) * LANE_HEIGHT + 12;
    inner.style.height = contentHeight + 'px';
    lanes.style.height = (contentHeight - TICK_HEIGHT) + 'px';

    // Hour ticks and labels.
    ticks.innerHTML = '';
    for (let minute = chartStart; minute <= chartEnd; minute += MIN_PER_HOUR) {
      const left = (minute - chartStart) * timelineScale;
      const tick = document.createElement('div');
      tick.className = 'absolute top-0 bottom-0 border-l border-neutral-900';
      tick.style.left = left + 'px';

      const label = document.createElement('span');
      label.className = 'absolute top-1.5 left-1.5 text-[9px] font-mono text-neutral-600 whitespace-nowrap';
      label.textContent = formatTime(minute);
      tick.appendChild(label);
      ticks.appendChild(tick);
    }

    // Background grid.
    lanes.style.backgroundImage =
      'linear-gradient(to right, #171717 1px, transparent 1px),' +
      'linear-gradient(to bottom, #101010 1px, transparent 1px)';
    lanes.style.backgroundSize =
      (MIN_PER_HOUR * timelineScale) + 'px 100%, 100% ' + LANE_HEIGHT + 'px';

    lanes.innerHTML = '';
    renderedBars = [];

    if (!visibleClasses.length) {
      const empty = document.createElement('div');
      empty.className = 'absolute inset-0 flex items-center justify-center text-xs font-mono text-neutral-600 px-4 text-center';
      empty.textContent = getException(selectedDate)
        ? 'No classes — holiday for this date.'
        : 'No classes match this view.';
      lanes.appendChild(empty);
    } else {
      sorted.forEach((item) => {
        const color = colorFor(item.semester);
        const left = (item.start - chartStart) * timelineScale;
        const width = Math.max((item.end - item.start) * timelineScale, 3);
        const top = item.lane * LANE_HEIGHT + 6;

        const bar = document.createElement('button');
        bar.type = 'button';
        bar.className = 'tl-bar absolute rounded-md border text-left overflow-hidden px-1.5 py-1';
        bar.style.left = left + 'px';
        bar.style.width = width + 'px';
        bar.style.top = top + 'px';
        bar.style.height = (LANE_HEIGHT - 12) + 'px';
        bar.style.background = color.bg;
        bar.style.borderColor = color.border;
        bar.style.color = color.text;
        bar.title = item.section + ' · ' + item.subject +
          (item.course ? ' (' + item.course + ')' : '') +
          '\n' + item.time +
          '\nTeacher: ' + (item.teacher || '—') +
          '\nRoom: ' + (item.room || '—');

        const primary = document.createElement('span');
        primary.className = 'flex items-center gap-1 text-[10px] font-mono font-semibold truncate';
        primary.innerHTML = '<span class="tl-live-dot"></span>' +
          escapeHtml(item.section) + ' · ' + escapeHtml(item.subject);

        const secondary = document.createElement('span');
        secondary.className = 'block text-[9px] font-mono opacity-70 truncate';
        secondary.textContent = [
          item.room ? 'Room ' + item.room : '',
          item.teacher || ''
        ].filter(Boolean).join(' · ');

        bar.appendChild(primary);
        bar.appendChild(secondary);
        bar.addEventListener('click', (event) => {
          event.stopPropagation();
          if (performance.now() < suppressClickUntil) return;
          setTime(item.start + 1);
        });

        lanes.appendChild(bar);
        renderedBars.push({ el: bar, start: item.start, end: item.end });
      });
    }

    renderLegend();
    renderTimelineStatus();
    updatePlayhead();
    scrollToPlayhead(true);
  }

  function renderLegend() {
    const semesters = Array.from(new Set(visibleClasses.map((item) => item.semester)))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const legend = $('legend');

    if (!semesters.length) {
      legend.innerHTML = '';
      return;
    }

    legend.innerHTML = semesters.map((semester) => {
      const color = colorFor(semester);
      return '<span class="inline-flex items-center gap-1">' +
        '<span class="w-2 h-2 rounded-sm" style="background:' + color.bg + ';border:1px solid ' + color.border + '"></span>' +
        'Sem ' + escapeHtml(semester) + '</span>';
    }).join('');
  }

  function renderTimelineStatus() {
    const day = DAYS[selectedDate.getDay()];
    const exception = getException(selectedDate);
    let status = '';

    if (exception) {
      status = day + ' · ' + (exception.name || 'No classes');
    } else if (!visibleClasses.length && dayClasses.length) {
      status = day + ' · 0 of ' + dayClasses.length + ' classes match this filter';
    } else if (!visibleClasses.length) {
      status = day + ' · no classes scheduled';
    } else {
      status = day + ' · ' + visibleClasses.length + ' ' + (visibleClasses.length === 1 ? 'class' : 'classes') +
        ' · ' + laneCount + ' timeline ' + (laneCount === 1 ? 'track' : 'tracks');
    }

    $('timeline-status').textContent = status;
  }

  function updatePlayhead() {
    const total = Math.max(1, chartEnd - chartStart);
    const x = (selectedMinutes - chartStart) * timelineScale;
    $('timeline-playhead').style.left = x + 'px';
    $('playhead-label').textContent = formatTime(selectedMinutes);

    const slider = $('time-slider');
    slider.min = chartStart;
    slider.max = chartEnd;
    slider.value = selectedMinutes;
    slider.style.setProperty('--fill', (((selectedMinutes - chartStart) / total) * 100).toFixed(2) + '%');

    $('scrub-label').textContent = formatTime(selectedMinutes);
    $('range-start').textContent = formatTime(chartStart);
    $('range-end').textContent = formatTime(chartEnd);
  }

  function scrollToPlayhead(center) {
    const scroll = $('timeline-scroll');
    const x = (selectedMinutes - chartStart) * timelineScale;

    function apply() {
      if (center) {
        scroll.scrollLeft = Math.max(0, x - scroll.clientWidth / 2);
      } else {
        const left = scroll.scrollLeft;
        const right = left + scroll.clientWidth;
        if (x < left + 48 || x > right - 48) {
          scroll.scrollLeft = Math.max(0, x - scroll.clientWidth / 2);
        }
      }
    }

    if (center) requestAnimationFrame(apply);
    else apply();
  }

  function emptyCard(message) {
    return '<div class="sm:col-span-2 lg:col-span-3 bg-[#050505] border border-neutral-900 border-dashed rounded-xl p-6 text-center text-xs font-mono text-neutral-500">' +
      escapeHtml(message) + '</div>';
  }

  function cardHtml(item) {
    const color = colorFor(item.semester);
    const duration = Math.max(1, item.end - item.start);
    const progress = Math.max(0, Math.min(100, ((selectedMinutes - item.start) / duration) * 100));
    const remaining = Math.max(0, Math.ceil(item.end - selectedMinutes));

    return '<article class="bg-[#050505] border border-neutral-900 rounded-xl p-4 space-y-3" style="border-color:' + color.border + '">' +
      '<div class="flex items-start justify-between gap-2">' +
        '<div class="min-w-0">' +
          '<p class="text-[10px] font-mono" style="color:' + color.text + '">SECTION ' + escapeHtml(item.section) + ' · SEM ' + escapeHtml(item.semester) + '</p>' +
          '<h3 class="text-white text-sm font-semibold truncate">' + escapeHtml(item.subject) +
            (item.course ? '<span class="text-neutral-500 font-normal"> · ' + escapeHtml(item.course) + '</span>' : '') +
          '</h3>' +
        '</div>' +
        '<span class="shrink-0 text-[9px] font-mono px-1.5 py-0.5 rounded border" style="color:' + color.text + ';border-color:' + color.border + ';background:' + color.bg + '">Running</span>' +
      '</div>' +
      '<div class="grid grid-cols-2 gap-2 text-[10px] font-mono">' +
        '<div class="bg-[#111] border border-neutral-800 rounded px-2 py-1.5 truncate text-neutral-300" title="' + escapeHtml(item.teacher) + '">' + escapeHtml(item.teacher || 'Teacher —') + '</div>' +
        '<div class="bg-[#111] border border-neutral-800 rounded px-2 py-1.5 truncate" style="color:' + color.text + '" title="' + escapeHtml(item.room) + '">' + (item.room ? 'Room ' + escapeHtml(item.room) : 'Room —') + '</div>' +
      '</div>' +
      '<div class="space-y-1">' +
        '<div class="flex justify-between text-[9px] font-mono text-neutral-500">' +
          '<span>' + formatTime(item.start) + '</span>' +
          '<span>' + remaining + ' min left</span>' +
          '<span>' + formatTime(item.end) + '</span>' +
        '</div>' +
        '<div class="h-1.5 bg-neutral-900 rounded-full overflow-hidden">' +
          '<div class="h-full rounded-full" style="width:' + progress.toFixed(1) + '%;background:' + color.text + '"></div>' +
        '</div>' +
      '</div>' +
    '</article>';
  }

  function renderCards() {
    const grid = $('running-grid');
    const count = $('running-count');
    const exception = getException(selectedDate);
    const running = visibleClasses
      .filter((item) => selectedMinutes >= item.start && selectedMinutes < item.end)
      .sort((a, b) => a.start - b.start || a.section.localeCompare(b.section));

    const filterLabel = selectedSection
      ? 'section ' + selectedSection
      : (selectedSemester ? 'semester ' + selectedSemester : 'all sections');
    count.textContent = running.length + ' running · ' + filterLabel;

    if (exception) {
      grid.innerHTML = emptyCard((exception.type === 'exam' ? 'Exam day' : 'Holiday') + ': ' +
        (exception.name || 'No classes scheduled') + '. Classes are suspended.');
      return;
    }

    if (!visibleClasses.length) {
      grid.innerHTML = emptyCard(dayClasses.length
        ? 'No classes match this filter. Try “All semesters” or “All sections”.'
        : 'No classes are scheduled for this date.');
      return;
    }

    if (!running.length) {
      const next = visibleClasses.filter((item) => item.start > selectedMinutes)
        .sort((a, b) => a.start - b.start)[0];
      const previous = visibleClasses.filter((item) => item.end <= selectedMinutes)
        .sort((a, b) => b.end - a.end)[0];

      let message = 'No classes are running at this time.';
      if (next) {
        message += ' Next: ' + next.section + ' · ' + next.subject + ' at ' + formatTime(next.start) + '.';
      } else if (previous) {
        message += ' The last class has ended for this day.';
      }
      grid.innerHTML = emptyCard(message);
      return;
    }

    grid.innerHTML = running.map(cardHtml).join('');
  }

  function updateTimeUi() {
    updatePlayhead();

    renderedBars.forEach((bar) => {
      bar.el.classList.toggle('is-active', selectedMinutes >= bar.start && selectedMinutes < bar.end);
    });

    const mode = isToday(selectedDate) && followNow ? 'Live now' : 'Preview';
    $('selected-time-label').textContent = mode + ' · ' + formatDate(selectedDate) + ' · ' + formatTime(selectedMinutes);
    renderCards();
  }

  function setTime(minutes) {
    followNow = false;
    selectedMinutes = Math.max(chartStart, Math.min(chartEnd, Math.round(minutes)));
    updateTimeUi();
    scrollToPlayhead(false);
  }

  function goToDate(date) {
    selectedDate = startOfDay(date);
    if (isToday(selectedDate)) {
      selectedMinutes = nowMinutes();
      followNow = true;
    } else {
      followNow = false;
    }
    render();
  }

  function shiftDate(days) {
    const date = new Date(selectedDate);
    date.setDate(date.getDate() + days);
    goToDate(date);
  }

  function updateDateInput() {
    $('date-input').value = dateKey(selectedDate);
  }

  function render() {
    buildDayClasses();
    applyFilters();
    computeChartRange();
    renderHolidayBanner();
    updateDateInput();
    renderTimeline();
    updateTimeUi();
  }

  function tickClock() {
    const now = new Date();
    $('clock').textContent = now.toLocaleTimeString('en-US', {
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    });

    if (!followNow || !isToday(selectedDate)) return;

    const current = now.getHours() * 60 + now.getMinutes();
    if (current === lastClockMinute) return;
    lastClockMinute = current;

    if (current < chartStart || current > chartEnd) {
      selectedMinutes = current;
      render();
    } else {
      selectedMinutes = current;
      updateTimeUi();
    }
  }

  function bindEvents() {
    $('prev-day').addEventListener('click', () => shiftDate(-1));
    $('next-day').addEventListener('click', () => shiftDate(1));
    $('today-btn').addEventListener('click', () => goToDate(new Date()));
    $('jump-now').addEventListener('click', () => goToDate(new Date()));
    $('back-15').addEventListener('click', () => setTime(selectedMinutes - 15));
    $('fwd-15').addEventListener('click', () => setTime(selectedMinutes + 15));

    $('date-input').addEventListener('change', (event) => {
      const value = event.target.value;
      if (!value) return;
      const parts = value.split('-').map(Number);
      if (parts.length !== 3 || parts.some((part) => Number.isNaN(part))) return;
      goToDate(new Date(parts[0], parts[1] - 1, parts[2]));
    });

    $('time-slider').addEventListener('input', (event) => {
      setTime(Number(event.target.value));
    });

    $('semester-select').addEventListener('change', (event) => {
      selectedSemester = event.target.value;
      selectedSection = '';
      populateSections();
      render();
    });

    $('section-select').addEventListener('change', (event) => {
      selectedSection = event.target.value;
      render();
    });

    const timeline = $('timeline-inner');
    const lanes = $('timeline-lanes');
    const scroll = $('timeline-scroll');

    function timeFromPointer(event) {
      const rect = lanes.getBoundingClientRect();
      const x = event.clientX - rect.left;
      return chartStart + x / timelineScale;
    }

    function endTimelineDrag(event) {
      if (dragPointerId === null || event.pointerId !== dragPointerId) return;

      const moved = dragMoved;
      const target = event.target;
      const clickedButton = target && typeof target.closest === 'function' && target.closest('button');
      const rect = timeline.getBoundingClientRect();
      const releasedInside = event.clientX >= rect.left && event.clientX <= rect.right &&
        event.clientY >= rect.top && event.clientY <= rect.bottom;

      dragPointerId = null;
      dragMoved = false;
      timeline.classList.remove('is-dragging');

      if (moved) {
        suppressClickUntil = performance.now() + 400;
      } else if (releasedInside && !clickedButton) {
        setTime(timeFromPointer(event));
      }
    }

    timeline.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      dragPointerId = event.pointerId;
      dragStartX = event.clientX;
      dragStartScrollLeft = scroll.scrollLeft;
      dragMoved = false;
    });

    window.addEventListener('pointermove', (event) => {
      if (dragPointerId === null || event.pointerId !== dragPointerId) return;

      const delta = event.clientX - dragStartX;
      if (!dragMoved && Math.abs(delta) > 4) {
        dragMoved = true;
        timeline.classList.add('is-dragging');
      }

      if (dragMoved) {
        scroll.scrollLeft = dragStartScrollLeft - delta;
        event.preventDefault();
      }
    });

    function cancelTimelineDrag() {
      dragPointerId = null;
      dragMoved = false;
      timeline.classList.remove('is-dragging');
    }

    window.addEventListener('pointerup', endTimelineDrag);
    window.addEventListener('pointercancel', endTimelineDrag);
    window.addEventListener('blur', cancelTimelineDrag);

    // Shift + wheel (or a horizontal trackpad gesture) scrolls the timeline.
    scroll.addEventListener('wheel', (event) => {
      const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
      if (event.shiftKey || horizontal) {
        scroll.scrollLeft += event.deltaX || event.deltaY;
        event.preventDefault();
      }
    }, { passive: false });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (data) {
          renderTimeline();
          updateTimeUi();
        }
      }, 150);
    });
  }

  async function load() {
    try {
      const response = await fetch(DATA_URL, { cache: 'no-store' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      data = await response.json();

      populateSemesters();
      populateSections();
      bindEvents();
      render();
      tickClock();
      setInterval(tickClock, 1000);
    } catch (error) {
      $('selected-time-label').textContent = 'Could not load routine data.';
      $('running-count').textContent = 'Offline';
      $('running-grid').innerHTML = emptyCard('Could not load data/routine_data.json. Serve the site over HTTP and refresh.');
      $('timeline-status').textContent = 'Routine data failed to load.';
      console.error(error);
    }
  }

  load();
})();
