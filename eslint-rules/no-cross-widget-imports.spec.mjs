import { RuleTester } from 'eslint';
import rule from './no-cross-widget-imports.mjs';

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
});

const widget = (name) => `src/frontend/components/${name}/Thing.tsx`;

tester.run('no-cross-widget-imports', rule, {
  valid: [
    {
      name: 'a widget may import shared UI',
      code: "import { Compound } from '../shared/Compound/Compound';",
      filename: widget('InformationBar'),
    },
    {
      name: 'settings may preview a widget',
      code: "import { RadarDisplay } from '../../Radar/components/RadarDisplay';",
      filename: 'src/frontend/components/Settings/sections/RadarSettings.tsx',
    },
    {
      name: 'a non-widget file may import a widget',
      code: "import { Standings } from '../Standings/Standings';",
      filename: 'src/frontend/components/shared/host/Host.tsx',
    },
    {
      name: 'a spec may compose widgets',
      code: "import { Standings } from '../Standings/Standings';",
      filename: 'src/frontend/components/PitWall/pitWallRaceStage.spec.ts',
    },
    {
      name: 'a story may compose widgets',
      code: "import { SessionBar } from '../Standings/components/SessionBar/SessionBar';",
      filename:
        'src/frontend/components/InformationBar/InformationBar.stories.tsx',
    },
    {
      name: 'a widget may lazily import its own module',
      code: "const load = () => import('./InformationBar');",
      filename: 'src/frontend/components/InformationBar/widget.ts',
    },
  ],
  invalid: [
    {
      name: 'sibling widget by relative import',
      code: "import { SessionBar } from '../Standings/components/SessionBar/SessionBar';",
      filename: widget('InformationBar'),
      errors: [
        {
          messageId: 'crossWidget',
          data: { from: 'InformationBar', to: 'Standings' },
        },
      ],
    },
    {
      name: 'sibling widget from a nested file',
      code: "import { SessionBar } from '../../Standings/components/SessionBar/SessionBar';",
      filename: 'src/frontend/components/InformationBar/components/Deep.tsx',
      errors: [
        {
          messageId: 'crossWidget',
          data: { from: 'InformationBar', to: 'Standings' },
        },
      ],
    },
    {
      name: 'sibling widget by alias',
      code: "import { Standings } from '@irdashies/frontend/components/Standings/Standings';",
      filename: widget('InformationBar'),
      errors: [
        {
          messageId: 'crossWidget',
          data: { from: 'InformationBar', to: 'Standings' },
        },
      ],
    },
    {
      name: 'sibling widget through export-from',
      code: "export { Standings } from '../Standings/Standings';",
      filename: widget('InformationBar'),
      errors: [
        {
          messageId: 'crossWidget',
          data: { from: 'InformationBar', to: 'Standings' },
        },
      ],
    },
    {
      name: 'sibling widget through a lazy import',
      code: "const load = () => import('../Standings/Standings');",
      filename: widget('InformationBar'),
      errors: [
        {
          messageId: 'crossWidget',
          data: { from: 'InformationBar', to: 'Standings' },
        },
      ],
    },
  ],
});
