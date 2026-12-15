const SUPABASE_URL = 'https://gdagwfqfduxihjwnucik.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_PWgIywPQmzo4exjMP4WjFg_lwqScbUU';
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const params = new URLSearchParams(location.search);
const guest = params.has('join');
let code = guest ? (params.get('r') || '').toUpperCase() : (localStorage.getItem('westlede-host-room') || '').toUpperCase();
let hostToken = guest ? '' : (code ? localStorage.getItem('westlede-host-token:' + code) || '' : '');
let teamId = guest && code ? localStorage.getItem('westlede-team:' + code) || '' : '';
let teamToken = guest && code ? localStorage.getItem('westlede-team-token:' + code) || '' : '';
let teamName = guest && code ? localStorage.getItem('westlede-teamname:' + code) || '' : '';
let roomId = '', roomState = null, hostPayload = null, tab = 'show', editing = 0;
let newQuestionMode = false;
let checkpointShown = false;
let working = false, refreshBusy = false, channel = null, subscribedRoom = '';
let questions = QUIZ.questions.map(q => ({prompt:q.question, options:q.answers.slice(), key:String(q.correctAnswer), timeLimit:q.timeLimit}));

const heading = '<p class="gold">JUMBO TIEL WESTLEDE</p><h1>De grote<br><span>kerstquiz</span></h1>';
const tree = '<svg class="tree" viewBox="0 0 380 405" aria-hidden="true"><use href="#party-tree"/></svg>';
const grove = '<svg class="grove" viewBox="0 0 240 110" aria-hidden="true"><use href="#forest"/></svg>';
const letter = i => String.fromCharCode(65 + i);
const tick = '<svg viewBox="0 0 24 24" class="tick" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="currentColor"/><path d="m6.5 12 3.7 3.7 7.4-7.5" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

async function rpc(name, args) {
  const {data, error} = await db.rpc(name, args);
  if (error) throw error;
  return data;
}
function set(content, kind='') {
  const panel = $('panel');
  panel.className = 'panel ' + kind;
  panel.innerHTML = content;
  panel.hidden = false;
}
function msg(text) { $('msg').textContent = text || ''; }
function welcome(body) { set('<div class="intro">' + heading + body + '</div>' + tree, 'welcome'); }
function teams() { return roomState?.teams || []; }
function activeQuestion() { return roomState?.question || null; }
function currentIndex() { return Number(roomState?.question_index ?? -1); }
function countLabel() {
  const answered = Number(hostPayload?.answered_count || 0);
  return teams().length + (teams().length === 1 ? ' team' : ' teams') +
    (currentIndex() < 0 ? '' : ' · ' + answered + ' antwoorden');
}
function choices(items, host) {
  return '<div id="answers">' + (items || []).map((value, i) =>
    '<button ' + (host ? 'disabled class="alt"' : 'data-value="' + (i + 1) + '"') +
    '><span class="letter">' + letter(i) + '</span><span>' + esc(value) + '</span></button>'
  ).join('') + '</div>';
}
function answerRow(label, text, correct) {
  return '<li' + (correct ? ' class="correct"' : '') + '><span class="letter">' + label +
    '</span><span>' + (correct ? '<span class="sr-only">Juist antwoord: </span>' : '') +
    esc(text) + '</span>' + (correct ? tick : '') + '</li>';
}
function reviewQuestions() {
  const rows = questions.map((q, i) =>
    '<article class="solution" id="solution-' + i + '" tabindex="-1"><h3><span class="qnumber">' +
    (i + 1) + '</span><span>' + esc(q.prompt) + '</span></h3><ul class="options">' +
    q.options.map((o, j) => answerRow(letter(j), o, Number(q.key) === j + 1)).join('') +
    '</ul><button class="small-edit" data-fill="' + i + '">Bewerk deze vraag</button></article>'
  ).join('');
  set('<div class="review-heading"><div><h2>Juiste antwoorden</h2><p>' + questions.length +
    ' vragen</p></div><select id="jump" aria-label="Ga naar vraag"><option value="">Ga naar vraag</option>' +
    questions.map((q, i) => '<option value="' + i + '">' + (i + 1) + '. ' + esc(q.prompt) + '</option>').join('') +
    '</select></div>' + rows, 'review');
}
function ranking() {
  return teams().slice().sort((a, b) => Number(b.score) - Number(a.score) ||
    String(a.name).localeCompare(String(b.name)));
}
function joinUrl() {
  const url = new URL(location.href);
  url.search = '';
  url.searchParams.set('join', '1');
  url.searchParams.set('r', code);
  url.hash = '';
  return url.toString();
}
function renderLobby() {
  if (guest) {
    welcome('<p>Je bent verbonden met de quiz. De quizmaster start zo meteen. Je team is <strong>' +
      esc(teamName) + '</strong>.</p><p id="count">' + countLabel() + '</p>');
    return;
  }
  const link = joinUrl();
  set('<div class="lobby"><div>' + heading +
    '<p>Scan de QR-code of open de link op je telefoon en voer de teamnaam in.</p>' +
    '<div class="join-info"><div><p>Deelnamecode <strong>' + esc(code) +
    '</strong></p><p id="count">' + countLabel() + '</p><p class="share-link">' + esc(link) +
    '</p><button id="copy-link" class="alt">Kopieer deelnamelink</button></div>' +
    '<div class="qr-card"><div id="qr" class="qr"></div><small>Scan om mee te doen</small></div></div>' +
    '<button id="next">Start de quiz</button></div></div>' + grove, 'waiting');
  if (window.QRCode && $('qr')) {
    $('qr').innerHTML = '';
    new QRCode($('qr'), {text:link, width:156, height:156, correctLevel:QRCode.CorrectLevel.M});
  }
}
function renderResults() {
  const list = ranking();
  set('<p class="gold">RESULTATEN</p><h2>Klassement</h2><ol class="ranking">' +
    list.map(t => '<li><span>' + esc(t.name) + '</span><strong>' +
      Number(t.score || 0) + (Number(t.score || 0) === 1 ? ' punt' : ' punten') +
      '</strong></li>').join('') + '</ol>' +
    (list.length ? '' : '<p>Er zijn nog geen teams aangemeld.</p>') + grove, 'standings');
}
function renderCheckpoint() {
  const number = currentIndex() + 1;
  const list = ranking();
  set('<p class="gold">TUSSENSTAND</p><h2>Na ' + number + ' vragen</h2><ol class="ranking">' +
    list.map(t => '<li><span>' + esc(t.name) + '</span><strong>' +
      Number(t.score || 0) + (Number(t.score || 0) === 1 ? ' punt' : ' punten') +
      '</strong></li>').join('') + '</ol>' +
    (list.length ? '' : '<p>Er zijn nog geen teams aangemeld.</p>') +
    '<button id="next">Verder met vraag ' + (number + 1) + '</button>' + grove, 'standings');
}
function renderEdit() {
  const canAdd = roomState?.status === 'lobby' && currentIndex() < 0;
  if (newQuestionMode) {
    set('<h2>Nieuwe vraag toevoegen</h2><p>Je kunt 2 tot 6 antwoordmogelijkheden invullen. De vraag wordt achteraan toegevoegd.</p>' +
      '<form id="edit"><label>Vraagtekst<textarea name="prompt" required></textarea></label>' +
      '<label>Antwoordopties (één per regel)<textarea name="options" rows="4" required></textarea></label>' +
      '<label>Nummer juiste antwoord<input name="key" type="number" min="1" max="6" value="1" required></label>' +
      '<label>Tijdslimiet in seconden<input name="timeLimit" type="number" min="5" max="180" value="20" required></label>' +
      '<button>Vraag toevoegen</button> <button type="button" class="alt" id="cancel-add">Annuleren</button></form>', 'edit');
    return;
  }
  const q = questions[editing];
  if (!q) { set('<p>Vraag niet gevonden.</p>'); return; }
  set('<h2>Vragen beheren</h2>' +
    (canAdd && questions.length < 100 ? '<button type="button" id="add-question">+ Vraag toevoegen</button>' :
      (canAdd ? '<p>Het maximum van 100 vragen is bereikt.</p>' : '')) +
    (!canAdd ? '<p>Nieuwe vragen toevoegen kan alleen voordat de quiz is gestart.</p>' : '') +
    '<label>Vraag<select id="pick">' +
    questions.map((item, i) => '<option value="' + i + '" ' + (i === editing ? 'selected' : '') +
      '>' + (i + 1) + '. ' + esc(item.prompt) + '</option>').join('') +
    '</select></label><form id="edit"><label>Vraagtekst<textarea name="prompt" required>' +
    esc(q.prompt) + '</textarea></label><label>Antwoordopties (één per regel)' +
    '<textarea name="options" rows="4">' + q.options.map(esc).join('\n') +
    '</textarea></label><label>Nummer juiste antwoord<input name="key" type="number" min="1" max="6" value="' +
    esc(q.key) + '" required></label><label>Tijdslimiet in seconden<input name="timeLimit" type="number" min="5" max="180" value="' +
    Number(q.timeLimit || 20) + '" required></label><button>Opslaan</button></form>', 'edit');
}
function renderQuestion() {
  const q = activeQuestion();
  if (!q) { set('<p>De vraag wordt geladen…</p>'); return; }
  const step = currentIndex();
  if (guest) {
    const me = teams().find(t => t.id === teamId);
    const alreadyAnswered = Number(me?.last_answered_question ?? -1) >= step;
    const player = alreadyAnswered
      ? '<p class="thanks">' + tick + ' Antwoord ontvangen. Wacht op de volgende vraag.</p>'
      : choices(q.options, false);
    set('<p class="gold">RONDE ' + (step + 1) + ' &nbsp;·&nbsp; ' + (step + 1) +
      ' / ' + roomState.question_count + '</p><h2>' + esc(q.prompt) + '</h2>' +
      '<p class="question-meta">Je hebt ' + Number(q.time_limit || 20) + ' seconden.</p>' +
      player + grove, 'question player');
  } else {
    set('<p class="gold">RONDE ' + (step + 1) + ' &nbsp;·&nbsp; ' + (step + 1) +
      ' / ' + roomState.question_count + '</p><h2>' + esc(q.prompt) + '</h2>' +
      choices(q.options, true) + '<div class="controls"><p id="count">' + countLabel() +
      '</p><button id="next">' + (step + 1 >= roomState.question_count ?
      'Toon het klassement' : ((step + 1) % 10 === 0 ?
      'Toon tussenstand' : 'Volgende vraag')) + '</button></div>' + grove,
      'question presenter');
  }
}
function render(force=false) {
  const hostReady = !guest && Boolean(code && hostToken);
  $('nav').hidden = !hostReady;
  if (hostReady) {
    for (const button of $('nav').querySelectorAll('[data-tab]')) {
      button.setAttribute('aria-pressed', String(tab === button.dataset.tab));
    }
  }
  if (!roomState) {
    if (guest) {
      if (!code) welcome('<p>De deelnamecode ontbreekt. Scan de QR-code van de quizmaster.</p>');
      else welcome('<p>Je wordt verbonden met de quiz…</p>');
    } else {
      welcome('<p>Open de quiz op de beamer. Teams kunnen met hun telefoon deelnemen via een QR-code.</p>' +
        '<p class="connection-note">Online quiz · live teams · gedeelde tussenstand</p>' +
        '<button id="create">Nieuwe quiz openen</button>');
    }
    return;
  }
  if (guest && !teamId) {
    if (roomState.status !== 'lobby') {
      welcome('<p>Deze quiz is al gestart. Je kunt niet meer deelnemen.</p>');
      return;
    }
    welcome('<p>Voer een teamnaam in om mee te doen.</p><form id="join">' +
      '<label>Teamnaam<input name="name" required maxlength="36" autocomplete="off"></label>' +
      '<button>Meedoen</button></form>');
    return;
  }
  if (tab === 'review' && hostReady) { reviewQuestions(); return; }
  if (tab === 'edit' && hostReady) { renderEdit(); return; }
  if (tab === 'results' || roomState.status === 'finished') { renderResults(); return; }
  if (roomState.status === 'lobby' || currentIndex() < 0) { renderLobby(); return; }
  if (!guest && checkpointShown) {
    renderCheckpoint();
    return;
  }
  renderQuestion();
}
function navigate(nextTab) { if (nextTab !== 'edit') newQuestionMode = false; tab = nextTab; msg(''); render(true); window.scrollTo(0, 0); }

async function setupRealtime() {
  if (!roomId || subscribedRoom === roomId) return;
  if (channel) await db.removeChannel(channel);
  subscribedRoom = roomId;
  channel = db.channel('westlede-room-' + roomId)
    .on('postgres_changes', {event:'*', schema:'public', table:'quiz_rooms', filter:'id=eq.' + roomId}, () => refreshRoom(true))
    .on('postgres_changes', {event:'*', schema:'public', table:'quiz_teams', filter:'room_id=eq.' + roomId}, () => refreshRoom(true))
    .subscribe();
}
async function refreshRoom(silent=false) {
  if (!code || refreshBusy) return;
  refreshBusy = true;
  try {
    if (!guest && !hostToken) throw new Error('Quizmastertoken ontbreekt. Maak een nieuwe quiz aan op deze browser.');
    if (guest) {
      roomState = await rpc('get_quiz_state', {p_code:code});
      hostPayload = null;
      // A host reset removes teams. Clear stale credentials on participant
      // devices so they can register again in the new lobby.
      if (teamId && !(roomState?.teams || []).some(team => team.id === teamId)) {
        localStorage.removeItem('westlede-team:' + code);
        localStorage.removeItem('westlede-team-token:' + code);
        localStorage.removeItem('westlede-teamname:' + code);
        teamId = '';
        teamToken = '';
        teamName = '';
      }
    } else {
      hostPayload = await rpc('get_host_state', {p_code:code, p_host_token:hostToken});
      roomState = hostPayload?.state || null;
      if (hostPayload?.questions) {
        questions = hostPayload.questions.map(q => ({prompt:q.prompt, options:q.options, key:String(q.correct_answer), timeLimit:q.time_limit}));
      }
    }
    if (!roomState) throw new Error('Deze quizcode bestaat niet meer.');
    roomId = roomState.room_id;
    await setupRealtime();
    // Do not rebuild the editor while the host is typing; periodic polling
    // and Realtime updates would otherwise erase unsaved form input.
    if (!( !guest && tab === 'edit' && $('edit'))) render(true);
  } catch (error) {
    if (!silent) {
      msg(error.message || 'Er ging iets mis bij het laden van de quiz.');
      if (!roomState && !guest) {
        welcome('<p>De database lijkt nog niet ingericht. Voer eerst <strong>supabase/schema.sql</strong> uit in de SQL Editor van Supabase.</p>' +
          '<button id="create">Opnieuw proberen / nieuwe quiz openen</button>');
      }
    }
  } finally { refreshBusy = false; }
}
async function createRoom() {
  if (working) return;
  working = true; msg('Quiz wordt aangemaakt…');
  try {
    const result = await rpc('create_quiz_room', {p_title:QUIZ.title, p_questions:QUIZ.questions});
    code = result.code;
    hostToken = result.host_token;
    localStorage.setItem('westlede-host-room', code);
    localStorage.setItem('westlede-host-token:' + code, hostToken);
    roomState = null; hostPayload = null; roomId = ''; subscribedRoom = '';
    tab = 'show';
    await refreshRoom();
  } catch (error) {
    msg(error.message || 'De quiz kon niet worden aangemaakt.');
    if (String(error.message || '').toLowerCase().includes('function') ||
        String(error.message || '').toLowerCase().includes('schema')) {
      welcome('<p>De database is nog niet ingericht. Open <strong>supabase/schema.sql</strong> in je GitHub-repository en voer de volledige SQL uit via Supabase → SQL Editor → New query.</p>' +
        '<button id="create">Opnieuw proberen</button>');
    }
  } finally { working = false; }
}
async function joinRoom(name) {
  if (working) return;
  working = true; msg('Je team wordt aangemeld…');
  try {
    const result = await rpc('join_quiz_room', {p_code:code, p_team_name:name});
    teamId = result.team_id;
    teamToken = result.team_token;
    teamName = result.team_name;
    localStorage.setItem('westlede-team:' + code, teamId);
    localStorage.setItem('westlede-team-token:' + code, teamToken);
    localStorage.setItem('westlede-teamname:' + code, teamName);
    await refreshRoom();
  } catch (error) { msg(error.message || 'Aanmelden is niet gelukt.'); }
  finally { working = false; }
}
async function advance() {
  if (working) return;
  const questionNumber = currentIndex() + 1;
  if (questionNumber > 0 && questionNumber % 10 === 0 &&
      questionNumber < Number(roomState?.question_count) && !checkpointShown) {
    checkpointShown = true;
    msg('');
    render(true);
    window.scrollTo(0, 0);
    return;
  }
  const wasCheckpoint = checkpointShown;
  checkpointShown = false;
  working = true; msg('Volgende vraag wordt geopend…');
  try {
    await rpc('advance_quiz', {p_code:code, p_host_token:hostToken});
    tab = 'show';
    await refreshRoom();
    window.scrollTo(0, 0);
  } catch (error) {
    checkpointShown = wasCheckpoint;
    render(true);
    msg(error.message || 'De volgende vraag kon niet worden geopend.');
  }
  finally { working = false; }
}
async function restartQuiz() {
  if (working) return;
  if (!confirm('Weet je zeker dat je de quiz opnieuw wilt beginnen? De scores worden gewist.')) return;
  working = true;
  try {
    await rpc('reset_quiz', {p_code:code, p_host_token:hostToken});
    checkpointShown = false;
    tab = 'show';
    await refreshRoom();
  } catch (error) { msg(error.message || 'Opnieuw starten is niet gelukt.'); }
  finally { working = false; }
}
async function sendAnswer(value) {
  if (working) return;
  working = true;
  try {
    await rpc('submit_quiz_answer', {p_code:code, p_team_id:teamId, p_team_token:teamToken, p_answer_index:Number(value)});
    msg('Antwoord ontvangen.');
    await refreshRoom();
  } catch (error) { msg(error.message || 'Je antwoord kon niet worden opgeslagen.'); }
  finally { working = false; }
}
async function saveQuestion(form) {
  if (working) return;
  const data = new FormData(form);
  const prompt = String(data.get('prompt') || '').trim();
  const options = String(data.get('options') || '').split('\n').map(s => s.trim()).filter(Boolean);
  const key = Number(data.get('key'));
  const timeLimit = Number(data.get('timeLimit'));
  if (!prompt || options.length < 2 || options.length > 6 || key < 1 || key > options.length) {
    msg('Vul een vraag, 2 tot 6 antwoordopties en een geldig nummer voor het juiste antwoord in.');
    return;
  }
  working = true;
  try {
    if (newQuestionMode) {
      hostPayload = await rpc('append_quiz_question', {
        p_code:code, p_host_token:hostToken,
        p_prompt:prompt, p_options:options, p_correct_answer:key, p_time_limit:timeLimit
      });
      roomState = hostPayload.state || roomState;
      questions = hostPayload.questions.map(q => ({prompt:q.prompt, options:q.options, key:String(q.correct_answer), timeLimit:q.time_limit}));
      editing = questions.length - 1;
      newQuestionMode = false;
      tab = 'edit';
      render(true);
      msg('Nieuwe vraag toegevoegd.');
    } else {
      hostPayload = await rpc('update_quiz_question', {
        p_code:code, p_host_token:hostToken, p_position:editing,
        p_prompt:prompt, p_options:options, p_correct_answer:key, p_time_limit:timeLimit
      });
      roomState = hostPayload.state || roomState;
      questions = hostPayload.questions.map(q => ({prompt:q.prompt, options:q.options, key:String(q.correct_answer), timeLimit:q.time_limit}));
      tab = 'review';
      render(true);
      msg('Vraag opgeslagen.');
    }
  } catch (error) { msg(error.message || 'De vraag kon niet worden opgeslagen.'); }
  finally { working = false; }
}
function copyJoinLink() {
  const link = joinUrl();
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(link).then(() => msg('De deelnamelink is gekopieerd.')).catch(() => msg(link));
  } else msg(link);
}

document.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.tab) { navigate(button.dataset.tab); return; }
  if (button.id === 'create') { await createRoom(); return; }
  if (button.id === 'next') { await advance(); return; }
  if (button.id === 'restart') { await restartQuiz(); return; }
  if (button.id === 'copy-link') { copyJoinLink(); return; }
  if (button.id === 'add-question') { newQuestionMode = true; msg(''); renderEdit(); return; }
  if (button.id === 'cancel-add') { newQuestionMode = false; renderEdit(); return; }
  if (button.dataset.value && guest) { await sendAnswer(button.dataset.value); return; }
  if (button.dataset.fill !== undefined) { editing = Number(button.dataset.fill); navigate('edit'); return; }
});
document.addEventListener('change', event => {
  if (event.target.id === 'jump' && event.target.value !== '') {
    const article = $('solution-' + event.target.value);
    article?.focus({preventScroll:true});
    article?.scrollIntoView({block:'start'});
    event.target.value = '';
  }
  if (event.target.id === 'pick') { editing = Number(event.target.value); render(true); }
});
document.addEventListener('submit', async event => {
  event.preventDefault();
  if (event.target.id === 'join') {
    const form = new FormData(event.target);
    await joinRoom(String(form.get('name') || '').trim());
  }
  if (event.target.id === 'edit') await saveQuestion(event.target);
});

async function init() {
  if (!guest && (!code || !hostToken)) {
    code = ''; hostToken = ''; render(true); return;
  }
  if (!code) { render(true); return; }
  await refreshRoom();
  if (!roomState && guest) welcome('<p>De quiz kon niet worden gevonden. Controleer de code via de quizmaster.</p>');
  if (!roomState && !guest) {
    code = ''; hostToken = ''; render(true);
  }
  if (roomState) window.setInterval(() => refreshRoom(true), 7000);
}
init();
