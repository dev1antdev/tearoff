import { IconContext } from '@phosphor-icons/react';
import { OVERLAY_ICONS } from '@irdashies/utils/overlayIcons';
import { useMemo, useState, useEffect } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import {
  useDashboard,
  useDrivingState,
  useFuelProjectionSnapshot,
} from '@irdashies/context';
import {
  FuelCalculatorHeader,
  FuelCalculatorGauge,
  FuelCalculatorConsumptionGrid,
  FuelCalculatorPitScenarios,
  FuelCalculatorTimeEmpty,
  FuelHistory,
  FuelCalculatorTargetMessage,
  FuelCalculatorConfidence,
  FuelCalculatorEconomyPredict,
  FuelCalculatorFinishFuel,
} from './widgets/FuelCalculatorWidgets';
import type { FuelCalculatorSettings, FuelCalculation } from './types';
import type { LayoutNode } from '@irdashies/types';
import { DEFAULT_FUEL_LAYOUT_TREE } from './defaults';
import { fuelDisplayUnit } from './fuelCalculations';

const EMPTY_DATA: FuelCalculation = {
  fuelLevel: 0,
  lastLapUsage: 0,
  avgLaps: 0,
  avg10Laps: 0,
  avgAllGreenLaps: 0,
  minLapUsage: 0,
  maxLapUsage: 0,
  lapsWithFuel: 0,
  lapsRemaining: 0,
  totalLaps: 0,
  fuelToFinish: 0,
  fuelToAdd: 0,
  canFinish: false,
  targetConsumption: 0,
  confidence: 'low',
  pitWindowOpen: 0,
  pitWindowClose: 0,
  currentLap: 0,
  fuelAtFinish: 0,
  avgLapTime: 0,
  projectedLapUsage: 0,
  maxQualify: null,
  fuelStatus: 'safe',
};

/**
 * Draws one node of a Fuel layout and its children.
 *
 * Defined here rather than inside the widget on purpose: a component declared
 * in another component's body is a new type on every render, so React unmounts
 * and remounts the whole layout whenever the projection updates. This one keeps
 * its identity, and only its props change.
 */
interface FuelLayoutNodeProps {
  node: LayoutNode;
  inCard?: boolean;
  cardClass: string;
  cardStyle: CSSProperties;
  renderWidget: (widgetId: string) => ReactNode;
}

const FuelLayoutNode = ({
  node,
  inCard = false,
  cardClass,
  cardStyle,
  renderWidget,
}: FuelLayoutNodeProps) => {
  if (!node || !node.type) return null;
  if (node.type === 'box') {
    const isHorizontalBox = node.direction === 'row';
    return (
      <div
        className={`flex flex-col w-full min-w-0 ${inCard ? '' : cardClass}`}
        style={{
          flex: `${node.weight || 1} 1 0%`,
          ...(inCard ? undefined : cardStyle),
        }}
      >
        <div
          className={`flex flex-1 ${isHorizontalBox ? 'flex-row items-center justify-around' : 'flex-col'} w-full`}
        >
          {Array.from(new Set(node.widgets || [])).map((widgetId) => (
            <div
              key={widgetId}
              data-widget-id={widgetId}
              className={`min-w-0 flex flex-col w-full ${isHorizontalBox ? 'flex-1' : 'flex-none'}`}
            >
              {renderWidget(widgetId)}
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (node.type === 'split' && node.direction === 'row') {
    const row = (
      <div className="flex flex-1 flex-row items-center h-full [&>*+*]:border-l [&>*+*]:overlay-divider">
        {node.children?.map((child: LayoutNode) => (
          <FuelLayoutNode
            key={child.id}
            node={child}
            inCard
            cardClass={cardClass}
            cardStyle={cardStyle}
            renderWidget={renderWidget}
          />
        ))}
      </div>
    );
    return inCard ? (
      row
    ) : (
      <div className={`flex flex-1 w-full ${cardClass}`} style={cardStyle}>
        {row}
      </div>
    );
  }
  if (node.type === 'split') {
    return (
      <div
        data-panel-stack={inCard ? undefined : true}
        className={`flex gap-1 min-w-0 ${node.direction === 'row' ? 'flex-row items-center' : 'flex-col'} h-full`}
        style={{ flex: `${node.weight || 1} 1 0%` }}
      >
        {node.children?.map((child: LayoutNode) => (
          <FuelLayoutNode
            key={child.id}
            node={child}
            inCard={inCard}
            cardClass={cardClass}
            cardStyle={cardStyle}
            renderWidget={renderWidget}
          />
        ))}
      </div>
    );
  }
  return null;
};

export const FuelCalculatorDisplay = ({
  fuelData,
  ...settings
}: FuelCalculatorSettings & { fuelData: FuelCalculation | null }) => {
  // Visual Edit Mode & Demo Mode
  const { editMode, currentDashboard } = useDashboard();
  const generalSettings = currentDashboard?.generalSettings;

  const projection = useFuelProjectionSnapshot();
  // Percent for a car on virtual energy, whatever fuel unit is chosen. The
  // data says which first, so a story or the demo decides for itself; the
  // live snapshot covers the moments before there is any data.
  const fuelUnits = fuelDisplayUnit(
    fuelData?.budget ?? projection?.budget,
    settings.fuelUnits
  );
  const visibilityKey = projection?.sessionType
    ? {
        Race: 'race',
        'Lone Qualify': 'loneQualify',
        'Open Qualify': 'openQualify',
        Practice: 'practice',
        'Offline Testing': 'offlineTesting',
      }[projection.sessionType]
    : undefined;
  const isSessionVisible = visibilityKey
    ? (settings.sessionVisibility?.[
        visibilityKey as keyof typeof settings.sessionVisibility
      ] ?? true)
    : true;

  // Derived Settings based on General linkage
  // Use the full string so compact vs ultra can be distinguished downstream
  const derivedCompactMode: 'off' | 'compact' | 'ultra' =
    settings.useGeneralCompactMode
      ? (generalSettings?.compactMode ?? 'off')
      : 'off';

  const derivedFontStyles = useMemo(() => {
    if (!settings.useGeneralFontSize || !generalSettings?.fontSize) {
      return settings.widgetStyles || {};
    }

    // Map general font size preset to pixel values
    const sizeMap: Record<
      string,
      { label: number; value: number; bar: number }
    > = {
      xs: { label: 10, value: 11, bar: 9 },
      sm: { label: 11, value: 12, bar: 10 },
      md: { label: 12, value: 13, bar: 11 },
      lg: { label: 13, value: 14, bar: 12 },
      xl: { label: 14, value: 15, bar: 13 },
      '2xl': { label: 15, value: 16, bar: 14 },
      '3xl': { label: 16, value: 17, bar: 15 },
      '4xl': { label: 17, value: 18, bar: 16 },
      '5xl': { label: 18, value: 19, bar: 17 },
      '6xl': { label: 19, value: 20, bar: 18 },
      '7xl': { label: 20, value: 21, bar: 19 },
      '8xl': { label: 21, value: 22, bar: 20 },
      '9xl': { label: 22, value: 23, bar: 21 },
    };

    const preset = sizeMap[generalSettings.fontSize] ?? sizeMap['sm'];

    // Return a virtual style object that all widgets will use
    // We simulate that every widget requested via widgetId gets these same sizes
    return new Proxy(
      {},
      {
        get: () => ({
          labelFontSize: preset.label,
          valueFontSize: preset.value,
          barFontSize: preset.bar,
        }),
      }
    ) as Record<
      string,
      {
        fontSize?: number;
        labelFontSize?: number;
        valueFontSize?: number;
        barFontSize?: number;
        height?: number;
      }
    >;
  }, [
    settings.useGeneralFontSize,
    settings.widgetStyles,
    generalSettings?.fontSize,
  ]);

  const layoutTree: LayoutNode = useMemo(() => {
    // If we have a custom layout tree in settings, use it
    if (
      settings.layoutTree &&
      (settings.layoutTree as Record<string, unknown>).type
    ) {
      return settings.layoutTree as LayoutNode;
    }

    // Fallback to default structure
    return DEFAULT_FUEL_LAYOUT_TREE;
  }, [settings.layoutTree]);

  const isOnTrack = projection?.isOnTrack ?? false;
  // A team-mate's stint in the user's own car, where the sim goes on writing
  // what the car has left: virtual energy, as things stand. The laps are
  // counted and the figures are live. For a car counted in litres the sim
  // writes no fuel level then, and the widget has nothing to show.
  const { isWatchingOwnCar } = useDrivingState();
  const isWatchedLive = isWatchingOwnCar && projection?.watched === true;

  const currentFuelLevel = projection?.fuelLevel;

  const predictiveUsage = fuelData?.projectedLapUsage || 0;
  const qualifyConsumption = fuelData?.maxQualify || null;

  const displayData = useMemo(() => {
    if (!fuelData) return EMPTY_DATA;
    return fuelData;
  }, [fuelData]);

  // Frozen snapshot of fuel data, updated only on lap changes.
  // Used by grid/scenarios/target widgets so pit-entry numbers stay
  // stable while live fuel level changes during refuelling.
  const [frozenFuelData, setFrozenFuelData] = useState(fuelData);

  useEffect(() => {
    if (fuelData) {
      setFrozenFuelData((prev) => {
        // Update snapshot if:
        // 1. We don't have a previous snapshot
        // 2. The current lap has changed
        // 3. The last finished lap count has changed (crucial for catching the update after crossing the line)
        if (
          !prev ||
          prev.currentLap !== fuelData.currentLap ||
          prev.lastFinishedLap !== fuelData.lastFinishedLap
        ) {
          return fuelData;
        }
        return prev;
      });
    }
  }, [fuelData]);

  // Frozen Display Data (for Grid)
  const frozenDisplayData = useMemo(() => {
    if (!frozenFuelData) {
      return EMPTY_DATA;
    }

    const level = frozenFuelData.fuelLevel;
    const avgFuelPerLap = frozenFuelData.avgLaps || frozenFuelData.lastLapUsage;
    const lapsWithFuel = avgFuelPerLap > 0 ? level / avgFuelPerLap : 0;
    const fuelAtFinish = level - frozenFuelData.lapsRemaining * avgFuelPerLap;

    return {
      ...frozenFuelData,
      fuelLevel: level,
      lapsWithFuel,
      pitWindowClose: frozenFuelData.currentLap + lapsWithFuel - 1,
      fuelAtFinish,
      targetScenarios: frozenFuelData.targetScenarios,
      maxQualify: qualifyConsumption,
    };
  }, [frozenFuelData, qualifyConsumption]);

  const hasSettings = !!settings;

  // Safety fallback
  if (!hasSettings) return <div className="text-red-400">Missing Settings</div>;

  if (
    !editMode &&
    settings?.showOnlyWhenOnTrack &&
    !(isOnTrack || isWatchedLive)
  ) {
    return null;
  }
  if (!editMode && !isSessionVisible) return <></>;

  const renderWidget = (widgetId: string) => {
    const widgetStyles = derivedFontStyles[widgetId] || derivedFontStyles; // Proxy or direct
    const widgetProps = {
      widgetId: widgetId,
      fuelData: fuelData,
      displayData: displayData,
      fuelUnits: fuelUnits,
      settings: settings,
      customStyles: widgetStyles,
      compactMode: derivedCompactMode,
    };

    switch (widgetId) {
      case 'fuelHeader':
        return <FuelCalculatorHeader {...widgetProps} />;
      case 'fuelGauge':
        return <FuelCalculatorGauge {...widgetProps} />;
      case 'fuelGrid':
        return (
          <FuelCalculatorConsumptionGrid
            {...widgetProps}
            fuelData={frozenFuelData}
            liveFuelData={fuelData}
            liveFuelLevel={currentFuelLevel}
            predictiveUsage={predictiveUsage}
            displayData={frozenDisplayData}
          />
        );
      case 'fuelScenarios':
        return (
          <FuelCalculatorPitScenarios
            {...widgetProps}
            fuelData={frozenFuelData}
            displayData={frozenDisplayData}
          />
        );
      case 'fuelTimeEmpty':
        return <FuelCalculatorTimeEmpty {...widgetProps} />;
      case 'fuelGraph':
      case 'historyGraph':
        return <FuelHistory {...widgetProps} />;
      case 'fuelTargetMessage':
        return (
          <FuelCalculatorTargetMessage
            {...widgetProps}
            fuelData={frozenFuelData}
            displayData={frozenDisplayData}
          />
        );
      case 'fuelConfidence':
        return <FuelCalculatorConfidence {...widgetProps} />;

      case 'fuelEconomyPredict':
        return (
          <FuelCalculatorEconomyPredict
            {...widgetProps}
            fuelData={frozenFuelData}
            displayData={displayData}
          />
        );
      case 'fuelAtFinish':
        return (
          <FuelCalculatorFinishFuel
            {...widgetProps}
            fuelData={frozenFuelData}
            displayData={frozenDisplayData}
          />
        );
      default:
        return null;
    }
  };

  // Cards: each section of the layout stacked down the widget is a card of
  // its own; boxes side by side share one card, a hairline between them. So a
  // card adds no more width or height than the single panel did (1px edges,
  // no padding of its own: the sub-widgets pad themselves), and a saved layout
  // keeps fitting its frame.
  const cardClass = `overlay-panel ${derivedCompactMode !== 'off' ? '' : 'px-1'}`;
  const cardStyle = {
    ['--bg-opacity' as string]: `${settings?.background?.opacity ?? 0}%`,
  };

  const currentFuelStatus = displayData.fuelStatus || 'safe';
  const showFuelStatusBorder = settings.showFuelStatusBorder ?? true;

  // A safe fuel state is the normal state, not an alert. Keep the cards' own
  // edges like Standings/Relative, and reserve colour for a warning that needs
  // action: then one outline in its colour rings the whole stack, over the
  // outer edges of the cards, so a Pit Wall or Gantry frame shows it once.
  const borderColorValue =
    showFuelStatusBorder && currentFuelStatus === 'caution'
      ? '#f59e0b'
      : showFuelStatusBorder && currentFuelStatus === 'danger'
        ? '#ef4444'
        : undefined;

  // The widget is a stack of cards, one per box of its layout, like the
  // session panels of Standings; a Pit Wall or Gantry frame closes it up.
  return (
    <IconContext.Provider value={OVERLAY_ICONS}>
      <div
        data-panel-stack
        className={`relative w-full flex flex-col box-border text-white overflow-hidden rounded-xl transition-[outline-color] duration-300 ${borderColorValue ? 'outline outline-1 -outline-offset-1' : ''}`}
        style={{ outlineColor: borderColorValue }}
      >
        {layoutTree ? (
          <FuelLayoutNode
            node={layoutTree}
            cardClass={cardClass}
            cardStyle={cardStyle}
            renderWidget={renderWidget}
          />
        ) : (
          <div className="text-red-400">Layout Error</div>
        )}
      </div>
    </IconContext.Provider>
  );
};
