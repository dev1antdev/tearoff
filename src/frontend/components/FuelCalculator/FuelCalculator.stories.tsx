import { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, type ReactNode, useState } from 'react';
import { FuelCalculator } from './FuelCalculator';
import {
  DynamicTelemetrySelector,
  ChannelSnapshotDecorator,
  TelemetryDecorator,
} from '@irdashies/storybook';
import { useFuelStore } from '@irdashies/context';
import { defaultFuelCalculatorSettings } from './defaults';
import type { FuelCalculation, FuelLapData } from './types';
import { demoFuelData } from './demoData';
import type { LayoutNode } from '@irdashies/types';

const OverlayFrame = ({
  children,
  height,
}: {
  children: ReactNode;
  height: 260 | 520;
}) => (
  <div
    className={`w-[300px] [&>div]:min-h-full ${height === 520 ? 'min-h-[520px]' : 'min-h-[260px]'}`}
  >
    {children}
  </div>
);

const strategyLayout: LayoutNode = {
  id: 'fuel-strategy',
  type: 'box',
  direction: 'col',
  widgets: ['fuelHeader', 'fuelGauge', 'fuelGrid'],
};

const strategyWithHistoryLayout: LayoutNode = {
  id: 'fuel-strategy-history',
  type: 'box',
  direction: 'col',
  widgets: ['fuelHeader', 'fuelGauge', 'fuelGrid', 'fuelGraph'],
};

const strategyWithPlanningLayout: LayoutNode = {
  id: 'fuel-strategy-planning',
  type: 'box',
  direction: 'col',
  widgets: [
    'fuelHeader',
    'fuelGauge',
    'fuelGrid',
    'fuelTargetMessage',
    'fuelScenarios',
  ],
};

const targetPitMessageLayout: LayoutNode = {
  id: 'fuel-target-pit-message',
  type: 'box',
  direction: 'col',
  widgets: ['fuelHeader', 'fuelGauge', 'fuelTargetMessage'],
};

const fuelSaveTargetsLayout: LayoutNode = {
  id: 'fuel-save-targets',
  type: 'box',
  direction: 'col',
  widgets: ['fuelHeader', 'fuelGauge', 'fuelEconomyPredict'],
};

const fuelAtFinishLayout: LayoutNode = {
  id: 'fuel-at-finish',
  type: 'box',
  direction: 'col',
  widgets: ['fuelHeader', 'fuelGauge', 'fuelAtFinish'],
};

const sideBySideLayout: LayoutNode = {
  id: 'fuel-side-by-side',
  type: 'split',
  direction: 'row',
  children: [
    {
      id: 'fuel-side-by-side-main',
      type: 'split',
      direction: 'col',
      weight: 2,
      children: [
        {
          id: 'fuel-side-by-side-gauge',
          type: 'box',
          direction: 'col',
          widgets: ['fuelHeader', 'fuelGauge'],
        },
        {
          id: 'fuel-side-by-side-grid',
          type: 'box',
          direction: 'col',
          widgets: ['fuelGrid'],
        },
      ],
    },
    {
      id: 'fuel-side-by-side-finish',
      type: 'box',
      direction: 'col',
      weight: 1,
      widgets: ['fuelAtFinish'],
    },
  ],
};

const baselineArgs = {
  ...defaultFuelCalculatorSettings,
  showOnlyWhenOnTrack: false,
  layoutTree: strategyLayout,
  showFuelStatusBorder: false,
};

const previewProjection = {
  isReplay: false,
  fuelLevel: demoFuelData.fuelLevel,
  fuelLevelPct: demoFuelData.fuelLevel / 60,
  currentLap: demoFuelData.currentLap,
  lapDistPct: 0.55,
  currentLapUsage: demoFuelData.currentLapUsage ?? 0,
  projectedLapUsage: demoFuelData.projectedLapUsage ?? 0,
  lastLapUsage: demoFuelData.lastLapUsage,
  sessionLapsRemain: demoFuelData.lapsRemaining,
  sessionTimeRemain: 2700,
  sessionTimeTotal: 3600,
  sessionFlags: 0,
  sessionState: 4,
  sessionNum: 0,
  sessionLaps: demoFuelData.totalLaps,
  calculatedTotalRaceLaps: demoFuelData.totalLaps,
  estimatedLapsRemaining: 0,
  hasValidRaceEstimate: false,
  isFixedLapRace: true,
  sessionType: 'Race',
  isOnTrack: true,
  fuelTankCapacity: 60,
  completedLaps: [],
  engine: {
    accumulatedRefuel: 0,
    isLapDistPctReset: false,
    lapCrossingTime: 180,
    lapStartFuel: 33.9,
    lastLap: 2,
    lastLapDistPct: 0.55,
    lastSessionFlags: 0,
    wasOnPitRoad: false,
  },
};

export default {
  component: FuelCalculator,
  title: 'widgets/FuelCalculator',
  args: baselineArgs,
  decorators: [
    TelemetryDecorator(),
    ChannelSnapshotDecorator({ 'fuel.projection': previewProjection }),
    (Story, context) => (
      <OverlayFrame
        height={
          context.id.includes('strategy-with-history') ||
          context.id.includes('pit-planning')
            ? 520
            : 260
        }
      >
        <Story />
      </OverlayFrame>
    ),
  ],
} satisfies Meta<typeof FuelCalculator>;

type Story = StoryObj<typeof FuelCalculator>;

/** The default overlay: one strategy hierarchy, aligned with Standings/Relative. */
export const Primary: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
  ],
  args: { ...baselineArgs, previewData: demoFuelData },
};

/**
 * Guards a short header-only overlay (275 x 50): the laps, Next pit and Stops
 * stay on one line inside the frame, as they did before the redesign.
 */
export const ShortHeader: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <div className="h-[50px] w-[275px] overflow-hidden [&>div]:h-full">
          <Story />
        </div>
      </MockFuelDataProvider>
    ),
  ],
  args: {
    ...baselineArgs,
    layoutTree: {
      id: 'header-only',
      type: 'split',
      direction: 'col',
      children: [
        {
          id: 'header',
          type: 'box',
          direction: 'col',
          widgets: ['fuelHeader'],
        },
      ],
    },
    previewData: {
      ...demoFuelData,
      confidence: 'medium',
      lapsRemaining: 103.4,
      pitWindowOpen: 18,
      stopsRemaining: 2,
    },
  },
};

/**
 * Guards a short, side-by-side layout: Tank, Time Empty and Fuel at End in one
 * row of a 310 x 85 frame. Boxes side by side share one card, a hairline
 * between them, so the row takes no more room than the single panel did and
 * the shortfall at the right stays inside the frame.
 */
/** The widest headline, a low-confidence range, at the same narrow width. */
export const NarrowHeaderRange: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <div className="w-[235px]">
          <Story />
        </div>
      </MockFuelDataProvider>
    ),
  ],
  args: {
    ...baselineArgs,
    previewData: {
      ...demoFuelData,
      confidence: 'low',
      lapsRemaining: 104.4,
    },
  },
};

/** A short estimate in a narrow header-only overlay (210 x 110) stays readable. */
export const NarrowShortEstimate: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <div className="h-[110px] w-[210px] overflow-hidden [&>div]:h-full">
          <Story />
        </div>
      </MockFuelDataProvider>
    ),
  ],
  args: {
    ...baselineArgs,
    layoutTree: {
      id: 'header-only',
      type: 'split',
      direction: 'col',
      children: [
        {
          id: 'header',
          type: 'box',
          direction: 'col',
          widgets: ['fuelHeader'],
        },
      ],
    },
    previewData: {
      ...demoFuelData,
      lapsRemaining: 37.4,
      pitWindowOpen: 16,
      stopsRemaining: 2,
    },
  },
};

export const SideBySideShort: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <div className="h-[85px] w-[310px] overflow-hidden [&>div]:h-full">
          <Story />
        </div>
      </MockFuelDataProvider>
    ),
  ],
  args: {
    ...baselineArgs,
    layoutTree: {
      id: 'side-by-side',
      type: 'split',
      direction: 'row',
      children: [
        { id: 'tank', type: 'box', direction: 'col', widgets: ['fuelGauge'] },
        {
          id: 'empty',
          type: 'box',
          direction: 'col',
          widgets: ['fuelTimeEmpty'],
        },
        {
          id: 'finish',
          type: 'box',
          direction: 'col',
          widgets: ['fuelAtFinish'],
        },
      ],
    },
    previewData: {
      ...demoFuelData,
      fuelLevel: 8,
      lapsWithFuel: 3.4,
      fuelAtFinish: -64.6,
      fuelStatus: 'danger',
    },
  },
};

/**
 * Guards the header at a narrow width: a long medium-confidence estimate
 * keeps clear of Next pit, its unit wrapping below it when needed.
 */
export const NarrowHeader: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <div className="w-[235px]">
          <Story />
        </div>
      </MockFuelDataProvider>
    ),
  ],
  args: {
    ...baselineArgs,
    previewData: {
      ...demoFuelData,
      confidence: 'medium',
      lapsRemaining: 103.4,
    },
  },
};

/** Guards the widest consumption label at a font size that exceeded the old fixed column. */
export const Avg10AtLargerFontSize: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    avgLapsCount: 10,
    widgetStyles: {
      fuelGrid: {
        labelFontSize: 14,
        valueFontSize: 15,
      },
    },
    previewData: demoFuelData,
  },
};

/** Fuel required at the next stop fits within the car's usable tank capacity. */
export const RefuelFitsTank: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: { ...baselineArgs, previewData: demoFuelData },
};

/** Fuel required exceeds one tank, signalling that another stop is necessary. */
export const RefuelExceedsTank: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    previewData: {
      ...demoFuelData,
      fuelLevel: 8,
      lapsWithFuel: 3.4,
      fuelToAdd: 66.9,
      pitWindowOpen: 4,
      pitWindowClose: 5.4,
      fuelAtFinish: -66.9,
      stopsRemaining: 2,
      earliestPitLap: 4,
      fuelStatus: 'danger',
    },
  },
};

/** Verifies that the layout tree, grid order, and visibility settings are applied. */
export const StrategyWithHistory: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    layoutTree: strategyWithHistoryLayout,
    fuelHistoryType: 'histogram',
    showLastLap: true,
    consumptionGridOrder: [
      'last',
      'avg',
      'max',
      'min',
      'avg10',
      'curr',
      'qual',
    ],
    previewData: demoFuelData,
  },
};

/** Text history within the complete strategy overlay. */
export const StrategyWithTableHistory: Story = {
  decorators: [
    ChannelSnapshotDecorator({
      'fuel.projection': {
        ...previewProjection,
        currentLap: 6,
        completedLaps: [2.28, 2.4, 2.3, 2.32, 2.4].map((fuelUsed, index) => ({
          lapNumber: index + 1,
          sessionNum: 0,
          fuelUsed,
          lapTime: 90,
          isGreenFlag: true,
          isValidForCalc: true,
          isOutLap: false,
          timestamp: Date.UTC(2026, 0, 1) + index * 90000,
        })),
      },
    }),
  ],
  args: {
    ...baselineArgs,
    layoutTree: strategyWithHistoryLayout,
    fuelHistoryType: 'table',
    fuelHistoryLapCount: 5,
    previewData: { ...demoFuelData, currentLap: 6, lastFinishedLap: 5 },
  },
};

export const StrategyWithThreeLapHistory: Story = {
  ...StrategyWithTableHistory,
  args: { ...StrategyWithTableHistory.args, fuelHistoryLapCount: 3 },
};

/** Planning tools deliberately sit below the core strategy, rather than competing with it. */
export const StrategyWithPitPlanning: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    layoutTree: strategyWithPlanningLayout,
    enableTargetPitLap: true,
    targetPitLap: 15,
    showFuelScenarios: true,
    previewData: demoFuelData,
  },
};

/** Isolates the target pit instruction so its copy and spacing can be reviewed. */
export const TargetPitMessage: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    layoutTree: targetPitMessageLayout,
    enableTargetPitLap: true,
    targetPitLap: 15,
    previewData: demoFuelData,
  },
};

/** Isolates the three fuel-save targets, including the selected recommendation. */
export const FuelSaveTargets: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    layoutTree: fuelSaveTargetsLayout,
    previewData: demoFuelData,
  },
};

/** Shows the optional, explicit fuel balance expected at the chequered flag. */
export const FuelAtFinish: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    layoutTree: fuelAtFinishLayout,
    previewData: demoFuelData,
  },
};

export const SideBySideGroups: Story = {
  args: { layoutTree: sideBySideLayout },
};

/** Confirms unit formatting without changing the strategy layout. */
export const Gallons: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    fuelUnits: 'gal',
    previewData: demoFuelData,
  },
};

/** An amber shell makes the approaching pit decision visible without relying on the table. */
export const Caution: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    showFuelStatusBorder: true,
    previewData: { ...demoFuelData, fuelStatus: 'caution' },
  },
};

/** A new session communicates uncertainty explicitly while calculations establish a trend. */
export const LowConfidence: Story = {
  decorators: [
    (Story) => (
      <MockFuelDataProvider lapCount={1}>
        <Story />
      </MockFuelDataProvider>
    ),
    TelemetryDecorator(),
  ],
  args: {
    ...baselineArgs,
    previewData: {
      ...demoFuelData,
      confidence: 'low',
      lapsRange: [28, 36],
    },
  },
};

/**
 * A Le Mans Ultimate LMGT3 on virtual energy, with the figures the recorded
 * Laguna Seca session gives: about 2.3 % a lap, and a tank that lasts about
 * as long as the energy does.
 */
const energyFuelData: FuelCalculation = {
  ...demoFuelData,
  budget: 'virtualEnergy',
  tank: { level: 41.5, laps: 17.9 },
  fuelLevel: 38.9,
  lastLapUsage: 2.33,
  currentLapUsage: 1.2,
  projectedLapUsage: 2.31,
  avgLaps: 2.29,
  avg10Laps: 2.29,
  avgAllGreenLaps: 2.29,
  minLapUsage: 2.25,
  maxLapUsage: 2.33,
  lapsWithFuel: 17,
  lapsRemaining: 32,
  totalLaps: 35,
  currentLap: 3,
  fuelToFinish: 73.3,
  fuelToAdd: 34.4,
  // As the live calculation has them: the window opens at the end of the
  // lap being driven, so the level to fill to is for a stop made then.
  pitWindowOpen: 4,
  pitWindowClose: 16,
  targetConsumption: 1.22,
  fuelAtFinish: -34.4,
  lapsPerStint: 43.7,
  targetScenarios: [
    { laps: 16, fuelPerLap: 2.43, isCurrentTarget: false },
    { laps: 17, fuelPerLap: 2.29, isCurrentTarget: true },
    { laps: 18, fuelPerLap: 2.16, isCurrentTarget: false },
  ],
  earliestPitLap: 4,
  fuelTankCapacity: 100,
};

const energyProjection = {
  ...previewProjection,
  budget: 'virtualEnergy' as const,
  tank: { level: 41.5, perLap: 2.32 },
  fuelLevel: energyFuelData.fuelLevel,
  fuelLevelPct: energyFuelData.fuelLevel / 100,
  currentLap: energyFuelData.currentLap,
  currentLapUsage: 1.2,
  projectedLapUsage: 2.31,
  lastLapUsage: 2.33,
  fuelTankCapacity: 100,
};

const energyDecorators: Story['decorators'] = [
  (Story) => (
    <MockFuelDataProvider>
      <Story />
    </MockFuelDataProvider>
  ),
  ChannelSnapshotDecorator({ 'fuel.projection': energyProjection }),
];

/**
 * Virtual energy in percent throughout, the level to set at the stop where a
 * car on fuel has the amount to add, and the tank on a line of its own.
 */
export const VirtualEnergy: Story = {
  decorators: energyDecorators,
  args: { ...baselineArgs, previewData: energyFuelData },
};

/** The tank will be empty before the energy is: its line says so, in amber. */
export const VirtualEnergyFuelEndsFirst: Story = {
  decorators: energyDecorators,
  args: {
    ...baselineArgs,
    previewData: { ...energyFuelData, tank: { level: 38.8, laps: 16.7 } },
  },
};

/** Enough energy to reach the flag: nothing to set, so the column says OK. */
export const VirtualEnergyNoStopNeeded: Story = {
  decorators: energyDecorators,
  args: {
    ...baselineArgs,
    previewData: {
      ...energyFuelData,
      lapsRemaining: 12,
      totalLaps: 15,
      fuelToFinish: 27.5,
      fuelToAdd: 0,
      canFinish: true,
      fuelAtFinish: 11.4,
      stopsRemaining: 0,
    },
  },
};

/** More than a full budget still to burn: fill to 100 %, and stop again. */
export const VirtualEnergyNeedsTwoStops: Story = {
  decorators: energyDecorators,
  args: {
    ...baselineArgs,
    previewData: {
      ...energyFuelData,
      lapsRemaining: 70,
      totalLaps: 73,
      fuelToFinish: 160.3,
      fuelToAdd: 61.1,
      fuelAtFinish: -121.4,
      stopsRemaining: 2,
    },
  },
};

/** The planning rows read as levels to fill to as well. */
export const VirtualEnergyPitPlanning: Story = {
  decorators: energyDecorators,
  args: {
    ...baselineArgs,
    layoutTree: strategyWithPlanningLayout,
    enableTargetPitLap: true,
    targetPitLap: 15,
    showFuelScenarios: true,
    previewData: energyFuelData,
  },
};

/** A live-data picker for checking the baseline against recorded sessions. */
export const DynamicTelemetry: Story = {
  decorators: [
    (Story, context) => {
      const [selectedPath, setSelectedPath] = useState(
        '/test-data/1745291694179'
      );

      return (
        <>
          <DynamicTelemetrySelector
            onPathChange={setSelectedPath}
            initialPath={selectedPath}
          />
          {TelemetryDecorator(selectedPath)(Story, context)}
        </>
      );
    },
  ],
};

const MockFuelDataProvider = ({
  children,
  lapCount = 30,
}: {
  children: ReactNode;
  lapCount?: number;
}) => {
  const addLapData = useFuelStore((state) => state.addLapData);
  const updateLapCrossing = useFuelStore((state) => state.updateLapCrossing);
  const clearAllData = useFuelStore((state) => state.clearAllData);

  useEffect(() => {
    clearAllData();

    const variations = [
      -0.3, 0, 0.05, -0.02, 0.02, -0.05, 0.08, 0, 0.01, -0.06, 0.15, -0.1, 0.03,
      -0.02, 0.05,
    ];
    const mockLaps: FuelLapData[] = Array.from(
      { length: lapCount },
      (_, index) => ({
        lapNumber: index + 1,
        fuelUsed: 2.1 + variations[index % variations.length],
        lapTime: 90 + (index % 3),
        isGreenFlag: true,
        isValidForCalc: true,
        isOutLap: false,
        timestamp: Date.UTC(2025, 0, 1) + index * 100000,
      })
    );

    mockLaps.forEach((lap) => addLapData(lap));
    updateLapCrossing(0.1, 35.5, 2700, 31, false);

    return () => clearAllData();
  }, [addLapData, clearAllData, lapCount, updateLapCrossing]);

  return <>{children}</>;
};
