# ScreenSide

Share a window or display from a Mac and ask questions about it from a paired phone browser. Sharing starts and stops with buttons and uses the browser's standard screen-sharing picker.

## Start on the Mac

1. Install Node.js 22–24 if needed. Open Terminal in this folder.
2. Start the server. To enable chat, enter an OpenAI API key using these commands in the default macOS shell (zsh). The command hides your key as you type. OpenAI API use is billed separately from a ChatGPT subscription.

   ```zsh
   read -s "OPENAI_API_KEY?OpenAI API key: "
   echo
   OPENAI_API_KEY="$OPENAI_API_KEY" node server.mjs
   ```

   To try screen sharing without chat, run `node server.mjs`.
3. Open the full link printed in Terminal in Chrome or Edge on the Mac. Select **Start sharing** and choose a window, tab, or display. If macOS denies access, enable screen recording for your browser in **System Settings → Privacy & Security → Screen & System Audio Recording**, then relaunch the browser.
4. On the same trusted Wi-Fi, open the pairing link on your phone in Safari or Chrome. Use the link for your Mac’s Wi-Fi address if more than one is displayed. Tap **Request access** and approve that device on the Mac.
5. Watch the live feed and type your first question. ScreenSide attaches the frame visible on your phone when you send it. Follow-up questions keep that frame and the last eight exchanges. Tap **Use current view** to switch the frame. The chat view empties when the session ends or the phone page reloads. The conversation context remains on the Mac until the sharing session ends.
6. Select **Stop sharing** on the Mac. To switch devices, stop and start a new sharing session with a new pairing link.

Keep the Mac awake, the server running, and the sharing tab open while using it. The phone may ask you to tap **Play live screen**. If the viewer cannot establish WebRTC, tap **Try Wi-Fi preview** when it appears. This mode refreshes screen images several times a second over local HTTP. If you leave the phone browser and the connection drops, use **Reconnect**. If the phone cannot open the link, check macOS local network permissions and firewall settings for Node and ensure the Wi-Fi permits device-to-device traffic. Local mode supports one viewer per session over IPv4.

## Data handling

WebRTC encrypts the live video connection. The local pairing, signaling, chat, and optional Wi-Fi preview routes use HTTP, so run this only on a trusted private network and keep the pairing link private. The app uses ephemeral session tokens and the Mac must approve each new viewer. For a chat request, the Mac sends the selected JPEG, the question, and recent conversation text to OpenAI over HTTPS using the Responses API. In local mode the API key stays on the Mac. Chat context lives in memory and ScreenSide does not record the live feed or write images to disk. Use this app for personal projects, learning, and permitted screen sharing.

The default API model is `gpt-5.4-mini`. Set `OPENAI_MODEL` to an image-capable Responses API model that accepts low reasoning effort to override it. Set `PORT` if port 8765 is occupied. If the app lists several addresses, you can set `SCREENSIDE_LAN_IP` to the Mac’s Wi-Fi IPv4 address before starting the server to offer only that address.

## Deploy to Render

1. In Render, create a **Blueprint** from this repository and choose the branch with `render.yaml`. It defines a single Node web service and runs `npm test` during the build.
2. Enter `OPENAI_API_KEY` in Render when prompted. For screen sharing only, omit the key when configuring a Web Service manually. Render generates `SCREENSIDE_HOST_KEY` for the Blueprint.
3. Open the service’s HTTPS URL in Chrome or Edge on the Mac. Copy `SCREENSIDE_HOST_KEY` from the service’s **Environment** page and enter it in **Unlock sharing**. Keep this key private. The phone only needs the one-time pairing link.
4. Start sharing and approve your phone. In hosted mode the phone can use a different network. ScreenSide sends several preview frames per second through Render over HTTPS. The host tab must stay open with active browser capture.

Keep the service at one instance. Pairing, the latest relay frame, and recent chat context live in the process’s memory and are lost on restart or redeploy. Hosted mode sends the live preview through the hosting provider. Local WebRTC mode keeps the live video peer-to-peer. Both modes send a selected frame to OpenAI when you ask a question.

To use another host, run `npm start` as a long-running Node service behind HTTPS. Set `SCREENSIDE_PUBLIC_URL` to the exact HTTPS origin, `SCREENSIDE_HOST_KEY` to a random base64 secret such as the output of `openssl rand -base64 32`, and `OPENAI_API_KEY` for chat. Preserve the public Host header when proxying to the app. The health endpoint is `/health`.

## Test

Run `npm test` with Node 22–24. The integration suite exercises local pairing and WebRTC signaling, HTTPS-hosted authorization and relay, frame delivery, and chat context with a stubbed model. Physical-device playback and OpenAI requests require a Mac, a phone, and an API key.
