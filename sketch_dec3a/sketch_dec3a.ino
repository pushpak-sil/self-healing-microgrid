#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <SoftwareSerial.h>

// LCD: I2C address 0x27, 16 columns, 2 rows
LiquidCrystal_I2C lcd(0x27, 16, 2);

// Bluetooth Telemetry Configuration
// Pin 10 = Arduino RX (connects directly to HC-05 TXD)
// Pin 11 = Arduino TX (connects directly to HC-05 RXD)
#define BT_RX_PIN 10
#define BT_TX_PIN 11
SoftwareSerial BTSerial(BT_RX_PIN, BT_TX_PIN);

// Potentiometers: simulated current inputs
#define POT1 A0
#define POT2 A1

// Relay inputs (active-LOW relay modules)
#define RELAY1 4 // K1: Branch 1
#define RELAY2 5 // K2: Branch 2
#define RELAY3 6 // K3: Backup/tie switch
#define RESET_BUTTON 2

#define RELAY_ON LOW
#define RELAY_OFF HIGH

const float MAX_SIMULATED_CURRENT = 5.0; 
const float FAULT_LIMIT = 3.0;           
const unsigned long FAULT_DELAY = 1000;        // 1.0s fault confirmation window
const unsigned long AUTO_CLEAR_DELAY = 1500;   // 1.5s healthy dwell before restoring a branch
const float CURRENT_DELTA_THRESHOLD = 0.08;    // Telemetry deadband filter

float current1 = 0.0;
float current2 = 0.0;

float lastSentCurrent1 = -99.0;
float lastSentCurrent2 = -99.0;
bool lastFault1 = false;
bool lastFault2 = false;
bool lastTie = false;

bool fault1 = false;
bool fault2 = false;
bool fault1Pending = false;
bool fault2Pending = false;
bool systemTripped = false;
bool manualTieOverride = false;

// Independent Per-Branch Auto-Clearing Timers
bool fault1ClearPending = false;
unsigned long fault1ClearStart = 0;

bool fault2ClearPending = false;
unsigned long fault2ClearStart = 0;

unsigned long fault1Start = 0;
unsigned long fault2Start = 0;

float readSimulatedCurrent(byte pin) {
  int adc = analogRead(pin);
  return (adc / 1023.0) * MAX_SIMULATED_CURRENT;
}

void setRelay(byte pin, bool enabled) {
  digitalWrite(pin, enabled ? RELAY_ON : RELAY_OFF);
}

void showLCD(const __FlashStringHelper *line1, const __FlashStringHelper *line2) {
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print(line1);
  lcd.setCursor(0, 1);
  lcd.print(line2);
}

void applyRelayStates() {
  if (!systemTripped) {
    setRelay(RELAY1, true);
    setRelay(RELAY2, true);
    setRelay(RELAY3, manualTieOverride ? true : false);
    return;
  }

  // Isolate only the branch/branches marked faulty
  setRelay(RELAY1, !fault1);
  setRelay(RELAY2, !fault2);

  // Tie closes if exactly one branch faulted, OR manual override is engaged
  bool tieAction = (fault1 != fault2) || manualTieOverride;
  if (fault1 && fault2 && !manualTieOverride) tieAction = false;
  setRelay(RELAY3, tieAction);
}

void sendBluetoothTelemetry() {
  bool tieState = (fault1 != fault2) || manualTieOverride;
  if (fault1 && fault2 && !manualTieOverride) tieState = false;

  BTSerial.print(F("DATA,B1:"));
  BTSerial.print(current1, 2);
  BTSerial.print(F(",B2:"));
  BTSerial.print(current2, 2);
  BTSerial.print(F(",F1:"));
  BTSerial.print(fault1);
  BTSerial.print(F(",F2:"));
  BTSerial.print(fault2);
  BTSerial.print(F(",TIE:"));
  BTSerial.println(tieState);

  lastSentCurrent1 = current1;
  lastSentCurrent2 = current2;
  lastFault1 = fault1;
  lastFault2 = fault2;
  lastTie = tieState;
}

void executeSystemReset() {
  if (current1 < FAULT_LIMIT && current2 < FAULT_LIMIT) {
    fault1 = false;
    fault2 = false;
    fault1Pending = false;
    fault2Pending = false;
    fault1ClearPending = false;
    fault2ClearPending = false;
    systemTripped = false;
    manualTieOverride = false;
    applyRelayStates();
    showLCD(F("SYSTEM RESET"), F("B1+B2 NORMAL"));
    Serial.println(F("SYSTEM RESET: Restored normal mode"));
    BTSerial.println(F("EVENT: Full System Reset -> Normal Grid Restored"));
    sendBluetoothTelemetry();
    delay(900);
  } else {
    showLCD(F("FAULT PRESENT"), F("RESET BLOCKED"));
    Serial.println(F("RESET BLOCKED: Reading exceeds threshold"));
    BTSerial.println(F("WARNING: Reset Rejected -> Fault Condition Still Active"));
    delay(700);
  }
}

void handleRemoteCommands() {
  while (BTSerial.available() > 0) {
    char cmd = (char)BTSerial.read();

    switch (cmd) {
      case 'R':
      case 'r':
        BTSerial.println(F("COMMAND: Manual Remote Reset Triggered"));
        executeSystemReset();
        break;

      case '1':
        fault1 = true;
        systemTripped = true;
        applyRelayStates();
        showLCD(F("REMOTE COMMAND"), F("B1 FORCE TRIP"));
        BTSerial.println(F("ALERT: REMOTE TRIP COMMAND -> ISOLATING B1"));
        sendBluetoothTelemetry();
        break;

      case '2':
        fault2 = true;
        systemTripped = true;
        applyRelayStates();
        showLCD(F("REMOTE COMMAND"), F("B2 FORCE TRIP"));
        BTSerial.println(F("ALERT: REMOTE TRIP COMMAND -> ISOLATING B2"));
        sendBluetoothTelemetry();
        break;

      case 'T':
      case 't':
        manualTieOverride = !manualTieOverride;
        applyRelayStates();
        if (manualTieOverride) {
          showLCD(F("REMOTE COMMAND"), F("TIE MANUAL ON"));
          BTSerial.println(F("EVENT: Manual Tie Override ENABLED"));
        } else {
          showLCD(F("REMOTE COMMAND"), F("TIE MANUAL OFF"));
          BTSerial.println(F("EVENT: Manual Tie Override DISABLED"));
        }
        sendBluetoothTelemetry();
        break;

      default:
        break;
    }
  }
}

void setup() {
  Serial.begin(9600);
  BTSerial.begin(9600);

  pinMode(RELAY1, OUTPUT);
  pinMode(RELAY2, OUTPUT);
  pinMode(RELAY3, OUTPUT);
  pinMode(RESET_BUTTON, INPUT_PULLUP);

  setRelay(RELAY1, false);
  setRelay(RELAY2, false);
  setRelay(RELAY3, false);

  lcd.init();
  lcd.backlight();

  showLCD(F("SELF HEALING"), F("MICROGRID"));
  BTSerial.println(F("SYSTEM: Microgrid Per-Branch Auto-Recloser Ready"));
  delay(1800);

  systemTripped = false;
  applyRelayStates();
  showLCD(F("SYSTEM STARTED"), F("B1+B2 NORMAL"));
  delay(1200);

  current1 = readSimulatedCurrent(POT1);
  current2 = readSimulatedCurrent(POT2);
  sendBluetoothTelemetry();
}

void loop() {
  handleRemoteCommands();

  current1 = readSimulatedCurrent(POT1);
  current2 = readSimulatedCurrent(POT2);

  // --- BRANCH 1 FAULT TRIP TIMING (> 3.0A for 1.0s) ---
  if (!fault1 && current1 > FAULT_LIMIT) {
    if (!fault1Pending) {
      fault1Pending = true;
      fault1Start = millis();
    }
    if (millis() - fault1Start >= FAULT_DELAY) {
      fault1 = true;
      fault1Pending = false;
      Serial.println(F("BRANCH 1 FAULT DETECTED"));
      BTSerial.println(F("ALERT: BRANCH 1 FAULT DETECTED -> ISOLATING B1"));
    }
  } else if (!fault1) {
    fault1Pending = false;
  }

  // --- BRANCH 1 AUTO-CLEAR TIMING (< 3.0A for 1.5s) ---
  if (fault1 && current1 < FAULT_LIMIT) {
    if (!fault1ClearPending) {
      fault1ClearPending = true;
      fault1ClearStart = millis();
    }
    if (millis() - fault1ClearStart >= AUTO_CLEAR_DELAY) {
      fault1 = false;
      fault1ClearPending = false;
      Serial.println(F("BRANCH 1 HEALTHY: Feeder Restored"));
      BTSerial.println(F("EVENT: Branch 1 Auto-Cleared -> Feeder Restored"));
    }
  } else if (fault1) {
    fault1ClearPending = false;
  }

  // --- BRANCH 2 FAULT TRIP TIMING (> 3.0A for 1.0s) ---
  if (!fault2 && current2 > FAULT_LIMIT) {
    if (!fault2Pending) {
      fault2Pending = true;
      fault2Start = millis();
    }
    if (millis() - fault2Start >= FAULT_DELAY) {
      fault2 = true;
      fault2Pending = false;
      Serial.println(F("BRANCH 2 FAULT DETECTED"));
      BTSerial.println(F("ALERT: BRANCH 2 FAULT DETECTED -> ISOLATING B2"));
    }
  } else if (!fault2) {
    fault2Pending = false;
  }

  // --- BRANCH 2 AUTO-CLEAR TIMING (< 3.0A for 1.5s) ---
  if (fault2 && current2 < FAULT_LIMIT) {
    if (!fault2ClearPending) {
      fault2ClearPending = true;
      fault2ClearStart = millis();
    }
    if (millis() - fault2ClearStart >= AUTO_CLEAR_DELAY) {
      fault2 = false;
      fault2ClearPending = false;
      Serial.println(F("BRANCH 2 HEALTHY: Feeder Restored"));
      BTSerial.println(F("EVENT: Branch 2 Auto-Cleared -> Feeder Restored"));
    }
  } else if (fault2) {
    fault2ClearPending = false;
  }

  // Update master tripped state
  systemTripped = (fault1 || fault2);

  // Manual push-button reset override
  if (digitalRead(RESET_BUTTON) == LOW) {
    executeSystemReset();
  }

  applyRelayStates();

  // LCD status display
  if (!systemTripped) {
    lcd.setCursor(0, 0);
    lcd.print(F("B1:"));
    lcd.print(current1, 1);
    lcd.print(F(" B2:"));
    lcd.print(current2, 1);
    lcd.print(F(" "));
    lcd.setCursor(0, 1);
    lcd.print(manualTieOverride ? F("TIE FORCED ON  ") : F("SYSTEM NORMAL  "));
  } else if (fault1 && !fault2) {
    lcd.setCursor(0, 0);
    lcd.print(F("B1: ISOLATED    "));
    lcd.setCursor(0, 1);
    lcd.print(fault1ClearPending ? F("B1 RESTORING..  ") : F("B2: BACKUP CMD  "));
  } else if (fault2 && !fault1) {
    lcd.setCursor(0, 0);
    lcd.print(F("B2: ISOLATED    "));
    lcd.setCursor(0, 1);
    lcd.print(fault2ClearPending ? F("B2 RESTORING..  ") : F("B1: BACKUP CMD  "));
  } else {
    // Both branches faulted (Blackout state)
    lcd.setCursor(0, 0);
    lcd.print(F("BOTH FAULTED    "));
    lcd.setCursor(0, 1);
    if (fault1ClearPending) {
      lcd.print(F("B1 RECOVERING.. "));
    } else if (fault2ClearPending) {
      lcd.print(F("B2 RECOVERING.. "));
    } else {
      lcd.print(F("BACKUP DISABLED "));
    }
  }

  // Event-driven telemetry transmission
  bool currentChanged = (abs(current1 - lastSentCurrent1) >= CURRENT_DELTA_THRESHOLD) ||
                        (abs(current2 - lastSentCurrent2) >= CURRENT_DELTA_THRESHOLD);

  bool currentTie = (fault1 != fault2) || manualTieOverride;
  if (fault1 && fault2 && !manualTieOverride) currentTie = false;

  bool stateChanged = (fault1 != lastFault1) || 
                      (fault2 != lastFault2) || 
                      (currentTie != lastTie);

  if (currentChanged || stateChanged) {
    sendBluetoothTelemetry();
  }

  delay(120);
}