import { defineElements } from "/assets/elements/index.ts";

const CSRF_COOKIE = "__Host-bae6-csrf";

const me = await fetch("/auth/me", { credentials: "same-origin" });
if (me.status === 401) {
  location.replace("/auth/login?returnTo=/");
} else if (me.ok) {
  defineElements();
  document.querySelector("bae6-chat").hidden = false;
  const signOut = document.getElementById("sign-out");
  signOut.hidden = false;
  signOut.addEventListener("click", async () => {
    const csrf = document.cookie
      .split("; ")
      .find((cookie) => cookie.startsWith(`${CSRF_COOKIE}=`))
      ?.slice(CSRF_COOKIE.length + 1);
    await fetch("/auth/logout", {
      method: "POST",
      credentials: "same-origin",
      headers: { "x-csrf-token": csrf ?? "" },
    });
    location.reload();
  });
} else {
  document.querySelector("main").textContent = "Sign-in is unavailable. Please try again shortly.";
}
