import type {SVGProps} from 'react';
const paths={
 wallet:'M3 6h15v14H3zM3 6l12-3 3 3M18 10h3v6h-7v-6z',
 receipt:'M5 3h14v18l-3-2-4 2-4-2-3 2zM8 8h8M8 12h8M8 16h5',
 truck:'M2 5h12v13H2zM14 9h4l4 4v5h-8M5 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
 building:'M4 21V7l8-4 8 4v14M2 21h20M9 21v-5h6v5M8 10h2m4 0h2M8 13h2m4 0h2',
 filePlus:'M5 3h9l5 5v13H5zM14 3v5h5M9 13h6m-3-3v6',

 folder:'M3 6h7l2 2h9v12H3z', refresh:'M20 7v5h-5M4 17v-5h5M5 8a8 8 0 0 1 14-2l1 6M4 12l1 6a8 8 0 0 0 14-2',
 hourglass:'M6 3h12M6 21h12M7 3v4l5 5-5 5v4M17 3v4l-5 5 5 5v4',
 chart:'M4 20V10M10 20V5M16 20v-8M22 20H2', donut:'M12 3v9h9A9 9 0 1 1 12 3zM15 2v7h7A9 9 0 0 0 15 2z',
 target:'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 12l9-9',
 arrowRight:'M4 12h15m-6-6 6 6-6 6', clipboard:'M8 4H4v17h16V4h-4M8 2h8v5H8zM8 13l3 3 5-6',

 dashboard:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
 plus:'M12 5v14M5 12h14', file:'M6 3h8l4 4v14H6zM14 3v5h4M9 12h6M9 16h6',
 check:'m5 12 4 4L19 6', money:'M5 7h14v10H5zM9 12h6M12 9v6', up:'M5 19 19 5M9 5h10v10', down:'M19 5 5 19M5 9v10h10',
 table:'M3 4h18v16H3zM3 9h18M9 9v11M15 9v11', risk:'M12 3 22 20H2zM12 9v5M12 17v.1',
 settings:'M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
 workflow:'M4 4h6v6H4zM14 14h6v6h-6zM10 7h7v7M7 10v7h7',
 users:'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-3a7 7 0 0 1 14 0v3M17 4a3 3 0 0 1 0 6M19 14a5 5 0 0 1 3 5v2',
 clock:'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
 swap:'M3 8h17l-4-4M21 16H4l4 4', menu:'M4 6h16M4 12h16M4 18h16',
 search:'M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM15 15l6 6',
 sidebar:'M3 4h18v16H3zM9 4v16', sun:'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2',
 moon:'M20.9 13.3A9 9 0 0 1 10.7 3.1 9 9 0 1 0 20.9 13.3Z',
 pin:'m8 3 8 0-1 7 4 4H5l4-4zM12 14v7', close:'m6 6 12 12M18 6 6 18', columns:'M3 4h18v16H3zM9 4v16M15 4v16'
} as const;
export type IconName=keyof typeof paths;
const aliases:Record<string,IconName>={'▦':'dashboard','＋':'plus','▤':'file','✓':'check','₫':'money','↗':'up','↙':'down','▥':'table','◇':'risk','⚙':'settings','▧':'table','⌘':'workflow','◎':'users','◷':'clock','⇄':'swap'};
export function Icon({name,size=16,...props}:SVGProps<SVGSVGElement>&{name:IconName;size?:number}){return <svg {...props} aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>}
export function NavigationIcon({symbol}:{symbol:string}){return <Icon name={aliases[symbol]??'file'}/>}
