# PEC Electrical Engineering Self-Healing Microgrid

The dashboard visualizes the two-branch Arduino demonstrator. The currents are scaled potentiometer readings. The schematic displays the relay commands and the resulting lamp states inferred from the netlist.

## Run locally

Use Node.js 22.12 or later.

    npm ci
    npm run dev

Open the URL Vite prints, usually **http://localhost:5173/**. Install dependencies before the demonstration. The app uses bundled assets and works offline on localhost.

## Live HC-05

1. Pair the HC-05 in the operating system using Bluetooth Classic SPP. PIN **1234** 
2. On Windows, find the outgoing HC-05 port under **Bluetooth and devices → Devices → More Bluetooth settings → COM Ports**. Close any terminal using that port.
3. Move either potentiometer slightly after connecting. The dashboard keeps the last measured values between transmissions and shows packet age. The link uses 9600 baud, 8N1.

The trip ring estimates the remaining confirmation time from the first over-limit packet. Only a received fault flag confirms that a breaker tripped. Invalid packets leave the last valid reading in place. **Remote Grid Reset** sends a single `R` byte over the connected HC-05. The Arduino accepts the reset only when both branch currents are below 3.00 A. Check **Events** for the transmit record and the Arduino's reply. The relay display follows the next telemetry frame.

Each tripped feeder recovers independently after its current stays below 3.00 A for 1.5 seconds. During a blackout, the first recovered feeder supplies both loads via K3 while the other breaker stays open. In live mode the Arduino controls recovery and the dashboard follows its telemetry. The countdown estimates recovery from received packets.

## Rehearse and record

Choose **Simulate Hardware** or open **?demo=1**. The pots and fault buttons generate the same packet format. Lower one pot to restore that feeder after the dwell, or use **Lower both** to start recovery on both feeders. **Remote Grid Reset** remains available and can clear both latches immediately when both currents are below the threshold. **Short spike** demonstrates a transient, and **Presentation** runs the scripted sequence when using Demo.

**Record & Replay** captures DATA packets and events. Stop recording, then export JSON for replay or CSV for analysis. Disconnect or stop Demo before replaying. Play the session or scrub the slider. The browser retains the current recording until you close or reload the page, so download it to keep it.

Keyboard shortcuts: **1**, **2**, and **3** inject Demo faults. **F** toggles fullscreen, **M** toggles sound, and **D** toggles Demo from standby.

[Live demo script](docs/live-demo.md) · [Dashboard screenshot](docs/dashboard-demo.png)

## Verify and deploy

    npm test
    npm run build
    npm run preview

The static build is in **dist/**. In the GitHub repository settings, select **Pages → Build and deployment → GitHub Actions**. Push to **main** or run the deployment workflow manually.
