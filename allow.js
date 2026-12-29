// Asks for access to embedded players. It's a separate tab because the browser's
// permission prompt closes the popup.

function showGranted() {
  $("allow").disabled = true;
  $("result").textContent = "Allowed. Go back to your video, open Leftoff and press the clock button.";
}

$("allow").addEventListener("click", async () => {
  setStatus("");
  try {
    if (await chrome.permissions.request(PLAYER_ACCESS)) showGranted();
    else setStatus("Not allowed. Leftoff can't read embedded players without it.");
  } catch (e) {
    setStatus("Could not ask for permission: " + e.message);
  }
});

chrome.permissions.contains(PLAYER_ACCESS).then((granted) => { if (granted) showGranted(); });
