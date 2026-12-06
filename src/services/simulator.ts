import { createDemoController } from './demoController.ts';
import type { DemoController } from './demoController.ts';

type Branch = 1 | 2;
type SimulatorStep = { wait: number; currents: [number, number] };

function normalCurrent() {
  return 1 + Math.random() * 1.5;
}

function* scenario(branch: Branch): Generator<SimulatorStep> {
  const normalSteps = 5 + Math.floor(Math.random() * 5);
  for (let index = 0; index < normalSteps; index++) {
    yield { wait: 700, currents: [normalCurrent(), normalCurrent()] };
  }

  const healthyCurrent = normalCurrent();
  if (branch === 1) {
    yield { wait: 2800, currents: [4.5, healthyCurrent] };
  } else {
    yield { wait: 2800, currents: [healthyCurrent, 4.5] };
    yield { wait: 3200, currents: [4.5, 4.5] };
    yield { wait: 2000, currents: [normalCurrent(), 4.5] };
  }
  yield { wait: 2000, currents: [normalCurrent(), normalCurrent()] };
}

function* simulation(ordered: boolean): Generator<SimulatorStep, never> {
  for (;;) {
    const first = ordered || Math.random() < 0.5 ? 1 : 2;
    yield* scenario(first);
    yield* scenario(first === 1 ? 2 : 1);
  }
}

export function startSimulator(onLine: (line: string) => void, ordered = false) {
  let steps = simulation(ordered);
  let controller: DemoController | undefined;
  let timer: ReturnType<typeof setTimeout>;

  const next = () => {
    const { value } = steps.next();
    controller?.setValues(value.currents);
    timer = setTimeout(next, value.wait);
  };

  timer = setTimeout(() => {
    controller = createDemoController(onLine, [1.8, 1.48]);
    timer = setTimeout(next, 700);
  }, 0);

  return {
    stop() {
      clearTimeout(timer);
      controller?.stop();
    },
    reset() {
      if (!controller?.reset()) return;
      clearTimeout(timer);
      steps = simulation(ordered);
      timer = setTimeout(next, 950);
    },
  };
}
