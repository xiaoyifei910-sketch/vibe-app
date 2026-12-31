import { api } from "/static/common.js";

const $ = (id) => document.getElementById(id);
const form = $("authForm");
const next = new URLSearchParams(location.search).get("next");
const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
let mode = "login";
let status = null;

function setMode(m) {
  mode = m;
  document.querySelectorAll("[data-mode]").forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
  const signup = m === "signup";
  $("authTitle").textContent = signup ? "Create your account" : "Sign in";
  $("submitBtn").textContent = signup ? "Create account" : "Sign in";
  $("nameField").hidden = !signup;
  form.password.autocomplete = signup ? "new-password" : "current-password";
  form.password.placeholder = signup ? "At least 8 characters" : "";
  $("authError").textContent = "";
  renderNote();
}

function renderNote() {
  const note = $("authNote");
  let text = "";
  if (status?.firstAccount && mode === "signup") {
    text = status.legacyLibrary
      ? "You're creating the first account here. The readings, highlights and notes already in Focus Reader will move into this account."
      : "You're creating the first account on this Focus Reader.";
  }
  note.hidden = !text;
  note.textContent = text;
}

document.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  $("authError").textContent = "";
  const body = { email: form.email.value.trim(), password: form.password.value, name: form.name.value.trim() };
  if (!body.email || !body.password) { $("authError").textContent = "Enter your email and password."; return; }
  $("submitBtn").disabled = true;
  try {
    await api(`/api/auth/${mode}`, { method: "POST", json: body });
    location.href = safeNext;
  } catch (err) {
    $("authError").textContent = err.message;
    $("submitBtn").disabled = false;
  }
});

status = await api("/api/auth/status");
if (status.user) location.href = safeNext;
if (!status.signupAllowed) document.querySelector(".auth-tabs").hidden = true;
setMode(status.firstAccount ? "signup" : "login");
form[status.firstAccount ? "name" : "email"].focus();
