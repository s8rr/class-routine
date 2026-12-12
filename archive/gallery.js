// Archived routine viewer.
// Reads archive/sessions.json, then loads archive/<folder>/routine_data.json.
// No GitHub API calls: archived sessions work offline and cannot be rate-limited.
(function () {
    'use strict';

    var DAYS = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday'];
    var ORDINAL = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];

    var el = {
        status: document.getElementById('archive-status'),
        sessionSelect: document.getElementById('session-select'),
        sessionMeta: document.getElementById('session-meta'),
        empty: document.getElementById('archive-empty'),
        emptyTitle: document.getElementById('archive-empty-title'),
        emptyBody: document.getElementById('archive-empty-body'),
        view: document.getElementById('archive-view'),
        term: document.getElementById('archive-term'),
        source: document.getElementById('archive-source'),
        semesterGrid: document.getElementById('semester-grid'),
        sectionSelect: document.getElementById('section-select'),
        summary: document.getElementById('section-summary'),
        weekGrid: document.getElementById('week-grid'),
        noClasses: document.getElementById('no-classes'),
        printBtn: document.getElementById('print-btn')
    };

    var state = {
        sessions: [],
        session: null,
        data: null,
        semester: null,
        section: null
    };

    function esc(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
        });
    }

    function setStatus(text, tone) {
        var colors = {
            idle: 'text-neutral-500',
            loading: 'text-amber-500',
            ready: 'text-green-500',
            error: 'text-red-500'
        };
        el.status.textContent = text;
        el.status.className = 'text-[11px] font-mono shrink-0 ' + (colors[tone] || colors.idle);
    }

    function loadJson(url) {
        return fetch(url, { cache: 'no-store' }).then(function (response) {
            if (!response.ok) throw new Error(url + ' returned ' + response.status);
            return response.json();
        });
    }

    function ordinal(number) {
        var n = Number(number);
        return ORDINAL[n - 1] || (number + 'th');
    }

    function parseClock(token) {
        var text = String(token || '').trim();
        var match = text.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
        if (!match) return 0;

        var hours = Number(match[1]);
        var minutes = Number(match[2]);
        var meridiem = (match[3] || '').toUpperCase();

        if (meridiem === 'PM' && hours !== 12) hours += 12;
        if (meridiem === 'AM' && hours === 12) hours = 0;
        return (hours * 60) + minutes;
    }

    function classStart(item) {
        return parseClock(String(item && item.time || '').split('-')[0]);
    }

    function courseTitle(code) {
        try {
            return typeof courseName === 'function' ? courseName(code) : '';
        } catch (err) {
            return '';
        }
    }

    function fillSessionSelect() {
        el.sessionSelect.innerHTML = '';
        state.sessions.forEach(function (session) {
            var option = document.createElement('option');
            option.value = session.id;
            option.textContent = session.label;
            el.sessionSelect.appendChild(option);
        });
        el.sessionSelect.disabled = state.sessions.length === 0;
    }

    function showError(title, message) {
        setStatus('Error', 'error');
        el.view.hidden = true;
        el.empty.classList.remove('hidden');
        el.emptyTitle.textContent = title;
        el.emptyBody.textContent = message;
    }

    function updateUrl() {
        var url = new URL(window.location.href);
        if (state.session) url.searchParams.set('session', state.session.id);
        if (state.semester) url.searchParams.set('sem', state.semester);
        if (state.section) url.searchParams.set('section', state.section);
        window.history.replaceState(null, '', url);
    }

    function renderSemesterButtons() {
        el.semesterGrid.innerHTML = '';
        var semesters = state.data && Array.isArray(state.data.semesters) ? state.data.semesters : [];

        semesters.forEach(function (semester) {
            var button = document.createElement('button');
            button.type = 'button';
            button.textContent = 'SEM ' + semester;
            button.setAttribute('aria-pressed', String(semester === state.semester));

            var base = 'px-2.5 py-1.5 rounded-md text-[11px] font-semibold tracking-wide border transition-colors';
            var active = 'bg-blue-600 border-blue-600 text-white shadow-sm shadow-blue-500/30';
            var inactive = 'bg-[#0a0a0a] border-neutral-800 text-neutral-400 hover:bg-neutral-900 hover:text-white hover:border-neutral-700';
            button.className = base + ' ' + (semester === state.semester ? active : inactive);

            button.addEventListener('click', function () {
                if (semester === state.semester) return;
                state.semester = semester;
                renderSemesterButtons();
                populateSections();
                renderWeek();
                updateUrl();
            });

            el.semesterGrid.appendChild(button);
        });
    }

    function sectionsForSemester(semester) {
        var data = state.data || {};
        var grouped = data.sections_by_semester && data.sections_by_semester[semester];
        if (Array.isArray(grouped) && grouped.length) return grouped.slice();

        return (Array.isArray(data.sections) ? data.sections : []).filter(function (section) {
            return String(section).indexOf(String(semester)) === 0;
        });
    }

    function populateSections(preferredSection) {
        var sections = sectionsForSemester(state.semester);
        el.sectionSelect.innerHTML = '';

        sections.forEach(function (section) {
            var option = document.createElement('option');
            option.value = section;
            option.textContent = 'Section ' + section;
            el.sectionSelect.appendChild(option);
        });

        if (!sections.length) {
            state.section = null;
            el.sectionSelect.disabled = true;
            var empty = document.createElement('option');
            empty.value = '';
            empty.textContent = 'No sections';
            el.sectionSelect.appendChild(empty);
            return;
        }

        state.section = sections.indexOf(preferredSection) !== -1 ? preferredSection : sections[0];
        el.sectionSelect.value = state.section;
        el.sectionSelect.disabled = false;
    }

    function classCard(item) {
        var code = item && item.subject ? item.subject : 'Class';
        var title = courseTitle(code);
        var teacher = item && item.teacher
            ? '<span class="bg-[#111] border border-neutral-800 px-2 py-0.5 rounded text-neutral-300">' + esc(item.teacher) + '</span>'
            : '';
        var room = item && item.room
            ? '<span class="bg-[#111] border border-neutral-800 px-2 py-0.5 rounded text-blue-400">Room ' + esc(item.room) + '</span>'
            : '';

        return '<article class="rounded-lg border border-neutral-900 bg-[#0a0a0a] p-3 space-y-1.5">' +
            '<p class="text-[10px] font-mono text-blue-400/90">' + esc(item && item.time) + '</p>' +
            '<h4 class="text-sm font-semibold text-white tracking-tight break-words">' + esc(code) + '</h4>' +
            (title ? '<p class="text-[11px] leading-snug text-neutral-500">' + esc(title) + '</p>' : '') +
            '<div class="flex flex-wrap gap-1 pt-1 text-[10px] font-mono">' + teacher + room + '</div>' +
            '</article>';
    }

    function dayColumn(day, items) {
        var sorted = items.slice().sort(function (a, b) {
            return classStart(a) - classStart(b);
        });

        var body = sorted.length
            ? sorted.map(classCard).join('')
            : '<p class="text-[10px] font-mono text-neutral-600 py-4 text-center">No classes</p>';

        return '<section class="arc-day rounded-xl border border-neutral-900 bg-[#050505] p-3">' +
            '<header class="flex items-center justify-between gap-2 border-b border-neutral-900 pb-2">' +
            '<h3 class="text-[11px] font-mono font-medium tracking-wide text-white">' + esc(day.toUpperCase()) + '</h3>' +
            '<span class="text-[10px] font-mono text-neutral-600">' + sorted.length + '</span>' +
            '</header>' +
            '<div class="space-y-2 mt-3">' + body + '</div>' +
            '</section>';
    }

    function renderWeek() {
        var routine = state.data && state.data.weekly_routine
            ? state.data.weekly_routine[state.section] || {}
            : {};

        var total = 0;
        var html = DAYS.map(function (day) {
            var items = Array.isArray(routine[day]) ? routine[day] : [];
            total += items.length;
            return dayColumn(day, items);
        }).join('');

        el.summary.textContent = ordinal(state.semester) + ' Semester · Section ' + state.section +
            ' · ' + total + ' class' + (total === 1 ? '' : 'es') + ' per week';

        el.weekGrid.innerHTML = html;
        el.weekGrid.classList.toggle('hidden', total === 0);
        el.noClasses.classList.toggle('hidden', total !== 0);
    }

    function openSession(session, initial) {
        state.session = session;
        state.data = null;
        state.semester = null;
        state.section = null;

        setStatus('Loading ' + session.label + '…', 'loading');
        el.sessionSelect.disabled = true;
        el.empty.classList.add('hidden');
        el.view.hidden = true;

        return loadJson(encodeURI(session.folder) + '/routine_data.json').then(function (data) {
            state.data = data;

            var semesters = Array.isArray(data.semesters) ? data.semesters : [];
            var wantedSemester = initial && initial.semester;
            state.semester = semesters.indexOf(wantedSemester) !== -1
                ? wantedSemester
                : semesters[0] || null;

            if (!state.semester) throw new Error('No semesters found in this archived routine.');

            var sectionCount = Array.isArray(data.sections) ? data.sections.length : 0;
            el.term.textContent = session.label;
            el.source.textContent = 'archive/' + session.folder + '/routine_data.json · ' +
                sectionCount + ' section' + (sectionCount === 1 ? '' : 's');
            el.sessionMeta.textContent = 'Archived session · ' + sectionCount + ' sections';

            renderSemesterButtons();
            populateSections(initial && initial.section);
            renderWeek();
            updateUrl();

            el.view.hidden = false;
            el.empty.classList.add('hidden');
            setStatus('Loaded', 'ready');
        }).catch(function (error) {
            console.error(error);
            showError(
                'Could not load this session',
                'The folder archive/' + session.folder + '/ is missing a valid routine_data.json file.'
            );
        }).then(function () {
            el.sessionSelect.disabled = false;
        });
    }

    function init() {
        loadJson('sessions.json').then(function (manifest) {
            var sessions = Array.isArray(manifest) ? manifest : manifest && manifest.sessions;
            if (!Array.isArray(sessions) || sessions.length === 0) {
                throw new Error('No archived sessions listed in archive/sessions.json.');
            }

            state.sessions = sessions.map(function (session) {
                return {
                    id: session.id || session.folder,
                    label: session.label || session.id || session.folder,
                    folder: session.folder || session.id
                };
            }).filter(function (session) {
                return !!session.folder;
            });

            if (state.sessions.length === 0) {
                throw new Error('No valid session folders listed in archive/sessions.json.');
            }

            fillSessionSelect();

            var params = new URLSearchParams(window.location.search);
            var wantedId = params.get('session');
            var session = state.sessions.filter(function (item) {
                return item.id === wantedId;
            })[0] || state.sessions[0];

            el.sessionSelect.value = session.id;
            openSession(session, {
                semester: params.get('sem'),
                section: params.get('section')
            });
        }).catch(function (error) {
            console.error(error);
            fillSessionSelect();
            el.sessionSelect.innerHTML = '<option value="">No sessions</option>';
            showError('Archive unavailable', error.message || 'Could not read archive/sessions.json.');
        });

        el.sessionSelect.addEventListener('change', function (event) {
            var session = state.sessions.filter(function (item) {
                return item.id === event.target.value;
            })[0];
            if (session) openSession(session);
        });

        el.sectionSelect.addEventListener('change', function (event) {
            state.section = event.target.value;
            renderWeek();
            updateUrl();
        });

        el.printBtn.addEventListener('click', function () {
            window.print();
        });
    }

    init();
})();
