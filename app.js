const state = {
  tasks: [],
  done: {},
  reminded: {},
  viewDate: toDateInputValue(new Date()),
  whatsapp: {
    configured: false,
    number: "",
    mode: "text"
  },
  calendarMonth: new Date().getMonth(),
  calendarYear: new Date().getFullYear(),
  graphMode: "weekly",
};

const elements = {
  taskForm: document.querySelector("#taskForm"),
  taskTitle: document.querySelector("#taskTitle"),
  taskTime: document.querySelector("#taskTime"),
  taskDuration: document.querySelector("#taskDuration"),
  taskRepeat: document.querySelector("#taskRepeat"),
  taskStartDate: document.querySelector("#taskStartDate"),
  taskDaysCount: document.querySelector("#taskDaysCount"),
  customDaysWrap: document.querySelector("#customDaysWrap"),
  notificationButton: document.querySelector("#notificationButton"),
  notificationButtonText: document.querySelector("#notificationButtonText"),
  permissionStatus: document.querySelector("#permissionStatus"),
  whatsappForm: document.querySelector("#whatsappForm"),
  whatsappNumber: document.querySelector("#whatsappNumber"),
  whatsappStatus: document.querySelector("#whatsappStatus"),
  todayLabel: document.querySelector("#todayLabel"),
  viewDate: document.querySelector("#viewDate"),
  prevDay: document.querySelector("#prevDay"),
  nextDay: document.querySelector("#nextDay"),
  taskCount: document.querySelector("#taskCount"),
  nextTask: document.querySelector("#nextTask"),
  clock: document.querySelector("#clock"),
  scheduleTitle: document.querySelector("#scheduleTitle"),
  clearDone: document.querySelector("#clearDone"),
  timeline: document.querySelector("#timeline"),
  emptyState: document.querySelector("#emptyState"),
  toast: document.querySelector("#toast"),
  toastTitle: document.querySelector("#toastTitle"),
  toastText: document.querySelector("#toastText"),
  toastClose: document.querySelector("#toastClose"),
  viewProfileModalBtn: document.querySelector("#viewProfileModalBtn"),
  profileModal: document.querySelector("#profileModal"),
  closeProfileModal: document.querySelector("#closeProfileModal"),
  modalUserPhoto: document.querySelector("#modalUserPhoto"),
  modalUserDisplayName: document.querySelector("#modalUserDisplayName"),
  modalUserEmail: document.querySelector("#modalUserEmail"),
  prevMonth: document.querySelector("#prevMonth"),
  nextMonth: document.querySelector("#nextMonth"),
  currentMonthYear: document.querySelector("#currentMonthYear"),
  calendarGrid: document.querySelector("#calendarGrid"),
  graphToggleWeek: document.querySelector("#graphToggleWeek"),
  graphToggleMonth: document.querySelector("#graphToggleMonth"),
};

const icons = {
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m20 6-11 11-5-5" /></svg>',
  undo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-1" /></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M19 6l-1 14H6L5 6" /><path d="M10 11v5M14 11v5" /></svg>',
};

let db = null;
let firebaseConfigured = false;
let userDocSubscription = null;
let currentUnmaskedNumber = "";

initialize();

async function initialize() {
  const today = new Date();
  elements.taskStartDate.value = toDateInputValue(today);
  elements.viewDate.value = state.viewDate;
  elements.taskTime.value = roundToNextQuarter(today);

  elements.taskForm.addEventListener("submit", addTask);
  elements.taskRepeat.addEventListener("change", updateRepeatFields);
  elements.notificationButton.addEventListener("click", requestNotificationPermission);
  elements.whatsappForm.addEventListener("submit", saveWhatsAppNumber);
  elements.whatsappNumber.addEventListener("focus", () => {
    elements.whatsappNumber.value = currentUnmaskedNumber;
  });
  elements.whatsappNumber.addEventListener("input", () => {
    const val = elements.whatsappNumber.value;
    if (!val.includes("*")) {
      currentUnmaskedNumber = val;
    }
  });
  elements.whatsappNumber.addEventListener("blur", () => {
    elements.whatsappNumber.value = maskPhoneNumber(currentUnmaskedNumber);
  });
  elements.viewDate.addEventListener("change", () => {
    state.viewDate = elements.viewDate.value || toDateInputValue(new Date());
    render();
  });
  elements.prevDay.addEventListener("click", () => moveViewDate(-1));
  elements.nextDay.addEventListener("click", () => moveViewDate(1));
  elements.clearDone.addEventListener("click", clearCompletedForView);
  elements.toastClose.addEventListener("click", hideToast);

  // Profile and Auth elements
  const profileBtn = document.querySelector("#profileBtn");
  const profileDropdown = document.querySelector("#profileDropdown");
  const signOutBtn = document.querySelector("#signOutBtn");
  const switchAccountBtn = document.querySelector("#switchAccountBtn");

  profileBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    profileDropdown.classList.toggle("hidden");
  });

  document.addEventListener("click", () => {
    profileDropdown.classList.add("hidden");
  });

  profileDropdown.addEventListener("click", (e) => {
    e.stopPropagation();
  });

  signOutBtn.addEventListener("click", () => {
    firebase.auth().signOut();
  });

  switchAccountBtn.addEventListener("click", () => {
    firebase.auth().signOut();
  });

  elements.viewProfileModalBtn.addEventListener("click", () => {
    profileDropdown.classList.add("hidden");
    openProfileModal();
  });
  elements.closeProfileModal.addEventListener("click", closeProfileModal);
  elements.prevMonth.addEventListener("click", () => changeCalendarMonth(-1));
  elements.nextMonth.addEventListener("click", () => changeCalendarMonth(1));
  elements.profileModal.addEventListener("click", (e) => {
    if (e.target === elements.profileModal) {
      closeProfileModal();
    }
  });

  window.addEventListener("popstate", () => {
    if (!elements.profileModal.hidden) {
      closeProfileModal(false);
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !elements.profileModal.hidden) {
      closeProfileModal();
    }
  });

  elements.graphToggleWeek.addEventListener("click", () => {
    state.graphMode = "weekly";
    elements.graphToggleWeek.classList.add("active");
    elements.graphToggleMonth.classList.remove("active");
    renderProgressGraph();
  });

  elements.graphToggleMonth.addEventListener("click", () => {
    state.graphMode = "monthly";
    elements.graphToggleMonth.classList.add("active");
    elements.graphToggleWeek.classList.remove("active");
    renderProgressGraph();
  });

  updateRepeatFields();
  updatePermissionStatus();
  render();
  window.addEventListener("resize", renderProgressGraph);

  // Load Firebase Config and Auth
  await setupAuthAndFirebase();

  window.setInterval(() => {
    renderClockAndNextTask();
    if (firebaseConfigured && firebase.auth().currentUser) {
      checkReminders();
    }
  }, 15000);
}

async function setupAuthAndFirebase() {
  try {
    const res = await fetch("/api/firebase-config");
    const config = await res.json();

    if (!config.apiKey || !config.projectId) {
      showConfigError("Firebase is not configured in .env on the server. Please add your credentials to the server config.");
      return;
    }

    firebase.initializeApp(config);
    db = firebase.firestore();
    firebaseConfigured = true;

    setupAuthListeners();
  } catch (error) {
    showConfigError("Could not load Firebase configuration from the server.");
  }
}

function showConfigError(message) {
  const loginOverlay = document.querySelector("#loginOverlay");
  const loginForm = document.querySelector("#loginForm");
  const googleBtn = document.querySelector("#googleSignInBtn");
  const errorDiv = document.querySelector("#loginError");

  loginOverlay.hidden = false;
  loginForm.hidden = true;
  googleBtn.hidden = true;
  errorDiv.textContent = message;
  errorDiv.hidden = false;
}

function setupAuthListeners() {
  const loginOverlay = document.querySelector("#loginOverlay");
  const loginForm = document.querySelector("#loginForm");
  const tabSignIn = document.querySelector("#tabSignIn");
  const tabSignUp = document.querySelector("#tabSignUp");
  const loginEmail = document.querySelector("#loginEmail");
  const loginPassword = document.querySelector("#loginPassword");
  const loginSubmitBtn = document.querySelector("#loginSubmitBtn");
  const loginError = document.querySelector("#loginError");
  const googleSignInBtn = document.querySelector("#googleSignInBtn");

  let isSignUpMode = false;

  tabSignIn.addEventListener("click", () => {
    isSignUpMode = false;
    tabSignIn.classList.add("active");
    tabSignUp.classList.remove("active");
    loginSubmitBtn.textContent = "Sign In";
    loginError.hidden = true;
  });

  tabSignUp.addEventListener("click", () => {
    isSignUpMode = true;
    tabSignUp.classList.add("active");
    tabSignIn.classList.remove("active");
    loginSubmitBtn.textContent = "Sign Up";
    loginError.hidden = true;
  });

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    loginError.hidden = true;
    loginSubmitBtn.disabled = true;
    loginSubmitBtn.textContent = "Please wait...";

    const email = loginEmail.value.trim();
    const password = loginPassword.value;

    try {
      let result;
      if (isSignUpMode) {
        result = await firebase.auth().createUserWithEmailAndPassword(email, password);
      } else {
        result = await firebase.auth().signInWithEmailAndPassword(email, password);
      }
      console.log("[Auth] Sign-in successful, user:", result.user?.uid);
      // Directly hide overlay on success
      loginOverlay.hidden = true;
      loginForm.reset();
    } catch (err) {
      console.error("[Auth] Sign-in error:", err.code, err.message);
      loginError.textContent = err.message;
      loginError.hidden = false;
    } finally {
      loginSubmitBtn.disabled = false;
      loginSubmitBtn.textContent = isSignUpMode ? "Sign Up" : "Sign In";
    }
  });

  googleSignInBtn.addEventListener("click", async () => {
    loginError.hidden = true;
    googleSignInBtn.disabled = true;
    googleSignInBtn.textContent = "Signing in...";
    const provider = new firebase.auth.GoogleAuthProvider();
    try {
      const result = await firebase.auth().signInWithPopup(provider);
      if (result.user) {
        loginOverlay.hidden = true;
      }
    } catch (err) {
      if (err.code === "auth/popup-blocked" || err.code === "auth/popup-closed-by-user") {
        console.warn("Google Sign-In popup blocked or closed. Falling back to redirect...");
        try {
          await firebase.auth().signInWithRedirect(provider);
        } catch (redirectErr) {
          loginError.textContent = redirectErr.message;
          loginError.hidden = false;
        }
      } else if (err.code !== "auth/cancelled-popup-request") {
        loginError.textContent = err.message;
        loginError.hidden = false;
      }
    } finally {
      googleSignInBtn.disabled = false;
      googleSignInBtn.innerHTML = `<svg viewBox="0 0 24 24" style="stroke:none;fill:currentColor;width:18px;height:18px;flex-shrink:0">
        <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
        <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
        <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" fill="#FBBC05"/>
        <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" fill="#EA4335"/>
      </svg> Sign in with Google`;
    }
  });

  // Password eye toggle
  const togglePassword = document.querySelector("#togglePassword");
  const eyeIconShow = document.querySelector("#eyeIconShow");
  const eyeIconHide = document.querySelector("#eyeIconHide");
  if (togglePassword) {
    togglePassword.addEventListener("click", () => {
      const isPassword = loginPassword.type === "password";
      loginPassword.type = isPassword ? "text" : "password";
      eyeIconShow.style.display = isPassword ? "none" : "";
      eyeIconHide.style.display = isPassword ? "" : "none";
    });
  }

  firebase.auth().onAuthStateChanged((user) => {
    console.log("[Auth] State changed, user:", user ? user.uid : "null (not logged in)");
    if (user) {
      loginOverlay.hidden = true;
      const displayName = user.displayName || (user.email ? user.email.split("@")[0] : "User");
      document.querySelector("#userDisplayName").textContent = displayName;
      document.querySelector("#userEmail").textContent = user.email || "";
      document.querySelector("#userPhoto").src = user.photoURL || "https://ui-avatars.com/api/?name=" + encodeURIComponent(displayName) + "&background=256f8f&color=fff";

      subscribeToUserDoc(user.uid);
    } else {
      if (userDocSubscription) {
        userDocSubscription(); // unsubscribe
        userDocSubscription = null;
      }
      loginOverlay.hidden = false;
      state.tasks = [];
      state.done = {};
      state.reminded = {};
      state.whatsapp.number = "";
      currentUnmaskedNumber = "";
      elements.whatsappNumber.value = "";
      render();
    }
  });
}

function subscribeToUserDoc(uid) {
  if (userDocSubscription) {
    userDocSubscription();
  }

  userDocSubscription = db.collection("users").doc(uid).onSnapshot((doc) => {
    if (doc.exists) {
      const data = doc.data();
      state.tasks = data.tasks || [];
      state.done = data.done || {};
      state.reminded = data.reminded || {};
      state.whatsapp.number = data.phoneNumber || "";
    } else {
      state.tasks = [];
      state.done = {};
      state.reminded = {};
      state.whatsapp.number = "";
    }
    currentUnmaskedNumber = state.whatsapp.number;
    if (document.activeElement !== elements.whatsappNumber) {
      elements.whatsappNumber.value = maskPhoneNumber(state.whatsapp.number);
    } else {
      elements.whatsappNumber.value = state.whatsapp.number;
    }
    refreshWhatsAppStatus();
    render();
    checkReminders();
  }, (err) => {
    console.error("Firestore subscription error:", err);
  });
}

async function getAuthHeaders() {
  const user = firebase.auth().currentUser;
  if (!user) return {};
  const token = await user.getIdToken();
  return {
    "Authorization": `Bearer ${token}`
  };
}

function addTask(event) {
  event.preventDefault();

  const title = elements.taskTitle.value.trim();
  const time = elements.taskTime.value;
  const duration = Number(elements.taskDuration.value);
  const repeat = elements.taskRepeat.value;
  const startDate = elements.taskStartDate.value;
  const daysCount = repeat === "custom" ? Number(elements.taskDaysCount.value) : getDefaultDaysCount(repeat);

  if (!title || !time || !duration || !startDate || !daysCount) {
    return;
  }

  if (repeat === "custom" && (daysCount < 2 || daysCount > 365)) {
    showToast("Check days", "Custom timetables can repeat for 2 to 365 days.");
    return;
  }

  state.tasks.push({
    id: crypto.randomUUID(),
    title,
    time,
    duration,
    repeat,
    startDate,
    daysCount,
    createdAt: new Date().toISOString(),
  });

  saveTasks();
  elements.taskForm.reset();
  elements.taskStartDate.value = startDate;
  elements.taskDuration.value = "60";
  elements.taskDaysCount.value = "14";
  elements.taskTime.value = time;
  updateRepeatFields();
  render();
}

function render() {
  const viewDate = parseDateInput(state.viewDate);
  const tasks = getTasksForDate(viewDate);
  const formattedDate = new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(viewDate);

  elements.viewDate.value = state.viewDate;
  elements.todayLabel.textContent = isSameDay(viewDate, new Date()) ? "Today" : formattedDate;
  elements.scheduleTitle.textContent = formattedDate;
  elements.taskCount.textContent = String(tasks.length);

  renderTimeline(tasks, viewDate);
  renderClockAndNextTask();
  renderProgressGraph();
}

function renderTimeline(tasks, viewDate) {
  elements.timeline.innerHTML = "";
  const sorted = [...tasks].sort((a, b) => a.time.localeCompare(b.time));
  elements.emptyState.hidden = sorted.length > 0;
  elements.timeline.hidden = sorted.length === 0;

  if (sorted.length === 0) {
    return;
  }

  const groups = new Map();
  sorted.forEach((task) => {
    if (!groups.has(task.time)) {
      groups.set(task.time, []);
    }
    groups.get(task.time).push(task);
  });

  groups.forEach((groupTasks, time) => {
    const block = document.createElement("div");
    block.className = "time-block";

    const stamp = document.createElement("div");
    stamp.className = "time-stamp";
    stamp.textContent = formatTime(time);

    const list = document.createElement("div");
    list.className = "task-list";

    groupTasks.forEach((task) => list.appendChild(createTaskCard(task, viewDate)));
    block.append(stamp, list);
    elements.timeline.appendChild(block);
  });
}

function createTaskCard(task, viewDate) {
  const instanceKey = getInstanceKey(task, viewDate);
  const done = Boolean(state.done[instanceKey]);
  const overdue = isTaskOverdue(task, viewDate);

  const card = document.createElement("article");
  card.className = `task-card${done ? " done" : ""}${overdue ? " overdue" : ""}`;

  const info = document.createElement("div");
  info.className = "task-info";

  const title = document.createElement("div");
  title.className = "task-title";
  const titleText = document.createElement("span");
  titleText.textContent = task.title;
  title.appendChild(titleText);

  const meta = document.createElement("div");
  meta.className = "task-meta";
  meta.append(
    createMeta(`${formatTime(task.time)} - ${formatTime(addMinutesToTime(task.time, task.duration))}`),
    createMeta(`${task.duration} min`),
    createMeta(getRepeatLabel(task)),
  );

  info.append(title, meta);

  const actions = document.createElement("div");
  actions.className = "task-actions";

  const doneButton = document.createElement("button");
  doneButton.type = "button";
  doneButton.title = done ? "Mark not completed" : "Mark completed";
  doneButton.setAttribute("aria-label", doneButton.title);
  doneButton.innerHTML = done ? icons.undo : icons.check;
  doneButton.addEventListener("click", () => toggleDone(task, viewDate));

  const deleteButton = document.createElement("button");
  deleteButton.type = "button";
  deleteButton.className = "delete";
  deleteButton.title = "Delete task";
  deleteButton.setAttribute("aria-label", "Delete task");
  deleteButton.innerHTML = icons.trash;
  deleteButton.addEventListener("click", () => deleteTask(task.id));

  actions.append(doneButton, deleteButton);
  card.append(info, actions);
  return card;
}

function createMeta(text) {
  const span = document.createElement("span");
  span.textContent = text;
  return span;
}

function renderClockAndNextTask() {
  const now = new Date();
  elements.clock.textContent = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(now);

  const todayTasks = getTasksForDate(now)
    .filter((task) => !state.done[getInstanceKey(task, now)])
    .filter((task) => getTaskDateTime(task, now) >= now)
    .sort((a, b) => a.time.localeCompare(b.time));

  elements.nextTask.textContent = todayTasks.length
    ? `${todayTasks[0].title} at ${formatTime(todayTasks[0].time)}`
    : "None";
}

function checkReminders() {
  const now = new Date();
  const todayTasks = getTasksForDate(now);

  todayTasks.forEach((task) => {
    const taskTime = getTaskDateTime(task, now);
    const diffMs = now.getTime() - taskTime.getTime();
    const instanceKey = getInstanceKey(task, now);

    if (diffMs >= 0 && diffMs < 900000 && !state.reminded[instanceKey] && !state.done[instanceKey]) {
      state.reminded[instanceKey] = new Date().toISOString();
      saveRemindedState();
      remind(task);
    }
  });
}

function remind(task) {
  const body = `${formatTime(task.time)} - ${task.title}`;
  showToast("Task reminder", body);

  if ("Notification" in window && Notification.permission === "granted") {
    new Notification("Task reminder", {
      body,
      tag: task.id,
      requireInteraction: false,
    });
  }

  // Automatically trigger WhatsApp reminder if configured
  if (state.whatsapp.configured && state.whatsapp.number) {
    sendWhatsAppMessage(
      `Task reminder: ${task.title} at ${formatTime(task.time)} (Duration: ${task.duration} min)`,
      {
        taskTitle: task.title,
        taskTime: formatTime(task.time),
        taskDate: new Intl.DateTimeFormat(undefined, {
          month: "short",
          day: "numeric",
          year: "numeric",
        }).format(new Date()),
        duration: `${task.duration} min`,
      }
    ).then((result) => {
      console.log("[WhatsApp Reminders] Automatic reminder sent:", result);
    }).catch((err) => {
      console.error("[WhatsApp Reminders] Failed to send automatic reminder:", err);
    });
  }
}

async function refreshWhatsAppStatus() {
  try {
    const headers = await getAuthHeaders();
    const response = await fetch("/api/whatsapp/status", { headers });
    const status = await response.json();
    state.whatsapp.configured = Boolean(status.configured);
    state.whatsapp.mode = status.mode || "text";
    updateWhatsAppStatus();
  } catch {
    state.whatsapp.configured = false;
    updateWhatsAppStatus("WhatsApp server check failed.");
  }
}

async function saveWhatsAppNumber(event) {
  event.preventDefault();
  const number = normalizePhoneNumber(currentUnmaskedNumber);

  if (!number) {
    updateWhatsAppStatus("Enter your number with country code, for example +91 XXXXXXXXXX.");
    return;
  }

  state.whatsapp.number = number;
  currentUnmaskedNumber = number;
  elements.whatsappNumber.blur();
  elements.whatsappNumber.value = maskPhoneNumber(number);

  updateWhatsAppStatus("WhatsApp number saved. Sending a test message...");
  await saveTasks();

  const result = await sendWhatsAppMessage(
    "Daily Routine test: WhatsApp reminders are connected.",
    {
      taskTitle: "Test reminder",
      taskTime: "now",
      taskDate: new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(new Date()),
      duration: "not set",
    },
  );

  updateWhatsAppStatus(result.ok ? "Test WhatsApp reminder sent." : result.error);
}

async function sendWhatsAppMessage(message, reminder = null) {
  if (!state.whatsapp.configured) {
    return { ok: false, error: "WhatsApp API is not configured on the server." };
  }

  if (!state.whatsapp.number) {
    return { ok: false, error: "Save your WhatsApp number first." };
  }

  try {
    const headers = await getAuthHeaders();
    console.log("[WhatsApp Client] Auth header present:", Boolean(headers["Authorization"]));
    headers["Content-Type"] = "application/json";
    const response = await fetch("/api/whatsapp/reminder", {
      method: "POST",
      headers,
      body: JSON.stringify({
        message,
        reminder,
      }),
    });
    const result = await response.json();
    console.log("[WhatsApp Client] Server response:", response.status, JSON.stringify(result));
    return {
      ok: Boolean(result.ok),
      error: result.error || "WhatsApp message failed.",
    };
  } catch (err) {
    console.error("[WhatsApp Client] Fetch error:", err);
    return { ok: false, error: "Could not reach the WhatsApp server." };
  }
}

function updateWhatsAppStatus(message) {
  if (message) {
    elements.whatsappStatus.textContent = message;
    return;
  }

  if (!state.whatsapp.configured) {
    elements.whatsappStatus.textContent = "Server needs WhatsApp Cloud API credentials.";
    return;
  }

  elements.whatsappStatus.textContent = state.whatsapp.number
    ? `Direct WhatsApp reminders are ready (${state.whatsapp.mode || "text"} mode).`
    : "Save your WhatsApp number with country code.";
}

async function requestNotificationPermission() {
  if (!("Notification" in window)) {
    updatePermissionStatus("This browser does not support notifications.");
    return;
  }

  const result = await Notification.requestPermission();
  updatePermissionStatus();

  if (result === "granted") {
    showToast("Notifications enabled", "Keep this page open to receive task reminders.");
  }
}

function updatePermissionStatus(message) {
  if (message) {
    elements.permissionStatus.textContent = message;
    return;
  }

  if (!("Notification" in window)) {
    elements.permissionStatus.textContent = "Notifications are not supported here.";
    elements.notificationButton.disabled = true;
    return;
  }

  if (Notification.permission === "granted") {
    elements.permissionStatus.textContent = "Notifications are enabled. Keep this page open.";
    elements.notificationButtonText.textContent = "Notifications enabled";
    elements.notificationButton.disabled = true;
    return;
  }

  if (Notification.permission === "denied") {
    elements.permissionStatus.textContent = "Notifications are blocked in browser settings.";
    return;
  }

  elements.permissionStatus.textContent = "Browser reminders need permission.";
}

function updateRepeatFields() {
  const repeat = elements.taskRepeat.value;
  const isCustom = repeat === "custom";
  elements.customDaysWrap.hidden = !isCustom;

  if (repeat === "week") {
    elements.taskDaysCount.value = "7";
  } else if (repeat === "one") {
    elements.taskDaysCount.value = "1";
  }
}

function moveViewDate(days) {
  const date = parseDateInput(state.viewDate);
  date.setDate(date.getDate() + days);
  state.viewDate = toDateInputValue(date);
  render();
}

function clearCompletedForView() {
  const viewDate = parseDateInput(state.viewDate);
  getTasksForDate(viewDate).forEach((task) => {
    delete state.done[getInstanceKey(task, viewDate)];
  });
  saveTasks();
  render();
}

function toggleDone(task, viewDate) {
  const instanceKey = getInstanceKey(task, viewDate);
  if (state.done[instanceKey]) {
    delete state.done[instanceKey];
  } else {
    state.done[instanceKey] = new Date().toISOString();
  }
  saveTasks();
  render();
}

function deleteTask(taskId) {
  state.tasks = state.tasks.filter((task) => task.id !== taskId);

  Object.keys(state.done).forEach((key) => {
    if (key.startsWith(`${taskId}:`)) {
      delete state.done[key];
    }
  });

  Object.keys(state.reminded).forEach((key) => {
    if (key.startsWith(`${taskId}:`)) {
      delete state.reminded[key];
    }
  });

  saveTasks();
  render();
}

function getTasksForDate(date) {
  const dateInput = toDateInputValue(date);

  return state.tasks.filter((task) => {
    if (task.repeat === "one") {
      return task.startDate === dateInput;
    }

    if (task.repeat === "week") {
      return isWithinTaskDateRange(task, date, 7);
    }

    return isWithinTaskDateRange(task, date, task.daysCount || 1);
  });
}

function getRepeatLabel(task) {
  if (task.repeat === "one") {
    return "One day";
  }

  if (task.repeat === "week") {
    return "1 week";
  }

  return `${task.daysCount || 1} days`;
}

function getDefaultDaysCount(repeat) {
  return repeat === "week" ? 7 : 1;
}

function isWithinTaskDateRange(task, date, daysCount) {
  const start = parseDateInput(task.startDate);
  const end = new Date(start);
  end.setDate(end.getDate() + daysCount - 1);
  return stripTime(date) >= stripTime(start) && stripTime(date) <= stripTime(end);
}

function isTaskOverdue(task, viewDate) {
  return isSameDay(viewDate, new Date()) && getTaskDateTime(task, viewDate) < new Date();
}

function getTaskDateTime(task, date) {
  const result = new Date(date);
  const [hours, minutes] = task.time.split(":").map(Number);
  result.setHours(hours, minutes, 0, 0);
  return result;
}

function getInstanceKey(task, date) {
  return `${task.id}:${toDateInputValue(date)}`;
}

function addMinutesToTime(time, minutesToAdd) {
  const [hours, minutes] = time.split(":").map(Number);
  const date = new Date();
  date.setHours(hours, minutes + minutesToAdd, 0, 0);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function formatTime(time) {
  const [hours, minutes] = time.split(":").map(Number);
  const date = new Date();
  date.setHours(hours, minutes, 0, 0);
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function roundToNextQuarter(date) {
  const next = new Date(date);
  next.setMinutes(Math.ceil(next.getMinutes() / 15) * 15, 0, 0);
  if (next.getHours() === 24) {
    next.setHours(23, 45, 0, 0);
  }
  return `${String(next.getHours()).padStart(2, "0")}:${String(next.getMinutes()).padStart(2, "0")}`;
}

function toDateInputValue(date) {
  const local = new Date(date);
  local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
  return local.toISOString().slice(0, 10);
}

function parseDateInput(value) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function stripTime(date) {
  const clean = new Date(date);
  clean.setHours(0, 0, 0, 0);
  return clean;
}

function isSameDay(first, second) {
  return toDateInputValue(first) === toDateInputValue(second);
}

function maskPhoneNumber(number) {
  if (!number) return "";
  const cleanNumber = number.trim();
  if (cleanNumber.length <= 2) return cleanNumber;
  return "*".repeat(cleanNumber.length - 2) + cleanNumber.slice(-2);
}

function normalizePhoneNumber(value) {
  const digits = String(value).replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15 ? digits : "";
}

function showToast(title, text) {
  elements.toastTitle.textContent = title;
  elements.toastText.textContent = text;
  elements.toast.hidden = false;
  window.clearTimeout(showToast.timeout);
  showToast.timeout = window.setTimeout(hideToast, 7000);
}

function hideToast() {
  elements.toast.hidden = true;
}

async function saveTasks() {
  if (!firebaseConfigured || !firebase.auth().currentUser) return;
  const uid = firebase.auth().currentUser.uid;
  try {
    const docRef = db.collection("users").doc(uid);
    try {
      await docRef.update({
        tasks: state.tasks,
        done: state.done,
        reminded: state.reminded,
        phoneNumber: state.whatsapp.number,
        timezoneOffset: new Date().getTimezoneOffset(),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    } catch (updateErr) {
      if (updateErr.code === "not-found" || String(updateErr).includes("not-found") || String(updateErr).includes("NOT_FOUND")) {
        await docRef.set({
          tasks: state.tasks,
          done: state.done,
          reminded: state.reminded,
          phoneNumber: state.whatsapp.number,
          timezoneOffset: new Date().getTimezoneOffset(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      } else {
        throw updateErr;
      }
    }
  } catch (err) {
    console.error("Firestore save tasks error:", err);
  }
}

async function saveRemindedState() {
  if (!firebaseConfigured || !firebase.auth().currentUser) return;
  const uid = firebase.auth().currentUser.uid;
  try {
    await db.collection("users").doc(uid).set({
      reminded: state.reminded
    }, { merge: true });
  } catch (err) {
    console.error("Firestore save reminded error:", err);
  }
}

function openProfileModal() {
  const loginOverlay = document.querySelector("#loginOverlay");
  if (loginOverlay) loginOverlay.hidden = true;

  elements.profileModal.hidden = false;

  // Push state to browser history for return/back button support
  if (!window.history.state || window.history.state.modal !== "profile") {
    window.history.pushState({ modal: "profile" }, "");
  }

  const user = firebase.auth().currentUser;
  if (user) {
    const displayName = user.displayName || (user.email ? user.email.split("@")[0] : "User");
    elements.modalUserDisplayName.textContent = displayName;
    elements.modalUserEmail.textContent = user.email || "";
    elements.modalUserPhoto.src = user.photoURL || "https://ui-avatars.com/api/?name=" + encodeURIComponent(displayName) + "&background=256f8f&color=fff";
  }

  state.calendarMonth = new Date().getMonth();
  state.calendarYear = new Date().getFullYear();
  renderCalendar();
}

function closeProfileModal(updateHistory = true) {
  elements.profileModal.hidden = true;
  if (updateHistory && window.history.state && window.history.state.modal === "profile") {
    window.history.back();
  }
}

function changeCalendarMonth(offset) {
  state.calendarMonth += offset;
  if (state.calendarMonth < 0) {
    state.calendarMonth = 11;
    state.calendarYear--;
  } else if (state.calendarMonth > 11) {
    state.calendarMonth = 0;
    state.calendarYear++;
  }
  renderCalendar();
}

function renderCalendar() {
  elements.calendarGrid.innerHTML = "";

  const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];

  elements.currentMonthYear.textContent = `${monthNames[state.calendarMonth]} ${state.calendarYear}`;

  const firstDay = new Date(state.calendarYear, state.calendarMonth, 1);
  let startDayIndex = firstDay.getDay() - 1; // 0 for Mon, 6 for Sun
  if (startDayIndex < 0) startDayIndex = 6;

  const totalDays = new Date(state.calendarYear, state.calendarMonth + 1, 0).getDate();

  // Fillers for the start of month
  for (let i = 0; i < startDayIndex; i++) {
    const emptyCell = document.createElement("div");
    emptyCell.className = "calendar-day empty-day";
    elements.calendarGrid.appendChild(emptyCell);
  }

  // Render day cells
  for (let day = 1; day <= totalDays; day++) {
    const dayCell = document.createElement("div");
    dayCell.className = "calendar-day";
    dayCell.innerHTML = `<span>${day}</span>`;

    const dateObj = new Date(state.calendarYear, state.calendarMonth, day);
    if (isSameDay(dateObj, new Date())) {
      dayCell.classList.add("today");
    }

    const dayTasks = getTasksForDate(dateObj);
    const totalTasks = dayTasks.length;
    let completedTasks = 0;
    const dateInputStr = toDateInputValue(dateObj);

    dayTasks.forEach((task) => {
      const instanceKey = `${task.id}:${dateInputStr}`;
      if (state.done[instanceKey]) {
        completedTasks++;
      }
    });

    const missedTasks = totalTasks - completedTasks;

    const dotSpan = document.createElement("span");
    dotSpan.className = "dot";

    const isFuture = stripTime(dateObj) > stripTime(new Date());

    if (totalTasks === 0) {
      dotSpan.className = "dot dot-empty";
      dayCell.setAttribute("data-tooltip", "No tasks scheduled");
    } else if (isFuture) {
      dotSpan.className = "dot dot-empty";
      dayCell.setAttribute(
        "data-tooltip",
        `${totalTasks} task${totalTasks > 1 ? "s" : ""} scheduled (future)`
      );
    } else {
      const ratio = completedTasks / totalTasks;
      dotSpan.className = "dot";

      if (ratio >= 0.9) {
        dotSpan.classList.add("dot-green");
      } else if (ratio >= 0.5) {
        dotSpan.classList.add("dot-orange");
      } else {
        dotSpan.classList.add("dot-red");
      }

      dayCell.setAttribute(
        "data-tooltip",
        `${totalTasks} task${totalTasks > 1 ? "s" : ""}: ${completedTasks} completed, ${missedTasks} missed`
      );
    }

    dayCell.appendChild(dotSpan);

    dayCell.addEventListener("click", () => {
      state.viewDate = dateInputStr;
      elements.viewDate.value = state.viewDate;
      render();
      closeProfileModal();
    });

    elements.calendarGrid.appendChild(dayCell);
  }

  // Fillers for the end of month to align the grid perfectly
  const totalGridCellsUsed = startDayIndex + totalDays;
  const remainingFillerCells = (7 - (totalGridCellsUsed % 7)) % 7;
  for (let i = 0; i < remainingFillerCells; i++) {
    const emptyCell = document.createElement("div");
    emptyCell.className = "calendar-day empty-day";
    elements.calendarGrid.appendChild(emptyCell);
  }
}

function renderProgressGraph() {
  const container = document.querySelector("#graphContainer");
  if (!container) return;

  const viewDate = parseDateInput(state.viewDate);
  const data = [];
  const dayRange = state.graphMode === "monthly" ? 30 : 7;

  // Calculate completed tasks for each day in the range ending on viewDate
  for (let i = dayRange - 1; i >= 0; i--) {
    const d = new Date(viewDate);
    d.setDate(d.getDate() - i);
    const dateInputStr = toDateInputValue(d);
    const dayTasks = getTasksForDate(d);

    let completed = 0;
    dayTasks.forEach((task) => {
      const instanceKey = `${task.id}:${dateInputStr}`;
      if (state.done[instanceKey]) {
        completed++;
      }
    });

    data.push({
      dateStr: dateInputStr,
      displayDate: d.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      completed: completed,
      total: dayTasks.length
    });
  }

  // Filter out days that don't have any tasks scheduled
  const filteredData = data.filter(d => d.total > 0);

  // If no days have tasks, render a helpful empty state
  if (filteredData.length === 0) {
    container.innerHTML = `
      <div class="empty-state" style="min-height: 180px;">
        <h3>No progress data yet</h3>
        <p>Your graph will plot here automatically as you complete days that have scheduled tasks.</p>
      </div>
    `;
    return;
  }

  // Find max completed tasks to scale the Y axis
  const maxCompleted = Math.max(...filteredData.map(d => d.completed), 1);
  // Ensure the Y axis has at least a range of 0-3 (or max completed)
  const yMax = Math.max(maxCompleted, 3);

  // SVG dimensions
  const containerWidth = container.clientWidth || 600;
  const containerHeight = container.clientHeight || 200;
  
  const padding = { top: 20, right: 50, bottom: 36, left: 36 };
  const graphWidth = containerWidth - padding.left - padding.right;
  const graphHeight = containerHeight - padding.top - padding.bottom;

  // Generate SVG content
  let svgContent = `<svg class="graph-svg" width="100%" height="100%">`;
  
  // Add gradient definition
  svgContent += `
    <defs>
      <linearGradient id="graphGradient" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.4"></stop>
        <stop offset="100%" stop-color="var(--accent)" stop-opacity="0.0"></stop>
      </linearGradient>
    </defs>
  `;

  // Draw Y-axis gridlines & labels (e.g. 4 horizontal lines)
  const gridLinesCount = 3;
  for (let i = 0; i <= gridLinesCount; i++) {
    const val = Math.round((yMax / gridLinesCount) * i);
    const y = padding.top + graphHeight - (val / yMax) * graphHeight;
    // Grid line
    svgContent += `<line class="graph-grid-line" x1="${padding.left}" y1="${y}" x2="${containerWidth - padding.right}" y2="${y}"></line>`;
    // Label
    svgContent += `<text class="graph-label y-axis" x="${padding.left - 8}" y="${y + 4}">${val}</text>`;
  }

  // Draw X-axis line
  svgContent += `<line class="graph-axis-line" x1="${padding.left}" y1="${padding.top + graphHeight}" x2="${containerWidth - padding.right}" y2="${padding.top + graphHeight}"></line>`;

  // Draw X-axis labels
  const points = [];
  const showLabelsInterval = Math.max(1, Math.ceil(filteredData.length / 8));

  filteredData.forEach((d, index) => {
    // If only one day with tasks, center it. Otherwise space out.
    const x = filteredData.length === 1
      ? padding.left + graphWidth / 2
      : padding.left + (index / (filteredData.length - 1)) * graphWidth;
    
    const y = padding.top + graphHeight - (d.completed / yMax) * graphHeight;
    points.push({ x, y, data: d });

    // Show labels dynamically to prevent crowding
    if (index % showLabelsInterval === 0 || index === filteredData.length - 1) {
      const labelY = padding.top + graphHeight + 16;
      // Use smart text-anchor to prevent first/last labels from being clipped
      let anchor = "middle";
      if (index === 0) anchor = "start";
      else if (index === filteredData.length - 1) anchor = "end";
      svgContent += `<text class="graph-label" x="${x}" y="${labelY}" text-anchor="${anchor}">${d.displayDate}</text>`;
      // Tick line
      svgContent += `<line class="graph-axis-line" x1="${x}" y1="${padding.top + graphHeight}" x2="${x}" y2="${padding.top + graphHeight + 4}"></line>`;
    }
  });

  // Generate paths if we have 2 or more points
  if (points.length > 1) {
    const pathD = points.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
    const areaD = `${pathD} L ${points[points.length - 1].x} ${padding.top + graphHeight} L ${points[0].x} ${padding.top + graphHeight} Z`;

    // Draw Area
    svgContent += `<path class="graph-area" d="${areaD}"></path>`;
    // Draw Line
    svgContent += `<path class="graph-line" d="${pathD}"></path>`;
  }

  // Draw interactive points/circles
  points.forEach((p, idx) => {
    svgContent += `<circle class="graph-point" cx="${p.x}" cy="${p.y}" r="4" 
      data-idx="${idx}"
      data-completed="${p.data.completed}"
      data-total="${p.data.total}"
      data-date="${p.data.displayDate}"></circle>`;
  });

  svgContent += `</svg>`;
  
  // Add tooltip div if not present
  let tooltip = container.querySelector(".graph-tooltip");
  if (!tooltip) {
    tooltip = document.createElement("div");
    tooltip.className = "graph-tooltip";
  }

  container.innerHTML = svgContent;
  container.appendChild(tooltip);

  // Hook up hover events for points
  const pointElements = container.querySelectorAll(".graph-point");
  pointElements.forEach((el) => {
    el.addEventListener("mouseenter", (e) => {
      const date = el.getAttribute("data-date");
      const completed = el.getAttribute("data-completed");
      const total = el.getAttribute("data-total");
      
      tooltip.innerHTML = `<strong>${date}</strong><br/>${completed} of ${total} tasks completed`;
      tooltip.classList.add("visible");
      
      const rect = el.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      tooltip.style.left = `${rect.left - containerRect.left + (rect.width / 2)}px`;
      tooltip.style.top = `${rect.top - containerRect.top}px`;
    });

    el.addEventListener("mouseleave", () => {
      tooltip.classList.remove("visible");
    });
  });
}
