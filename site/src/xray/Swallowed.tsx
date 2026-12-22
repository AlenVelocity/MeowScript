// What the X-ray found next to each section. All drawn into a 100 by 100 box.

const OBJECTS = {
  fish: (
    <>
      <path className="bone" d="M8 50C16 32 30 28 38 34L34 50 38 66C30 72 16 68 8 50Z" />
      <circle className="hole" cx="21" cy="46" r="4" />
      <path className="bone" d="M78 50L96 32C92 44 92 56 96 68Z" />
      <path className="bone-line" d="M36 50H80M45 34V66M54 32V68M63 36V64M72 42V58" />
    </>
  ),
  bell: (
    <>
      <path className="metal" d="M50 14C72 14 86 30 86 50S72 88 50 88 14 72 14 50 28 14 50 14ZM42 4H58V16H42Z" />
      <path className="hole" d="M22 56H78V62H56L54 80H46L44 62H22Z" />
      <circle className="metal" cx="50" cy="72" r="7" />
    </>
  ),
  coins: (
    <>
      <circle className="metal" cx="36" cy="40" r="26" />
      <circle className="metal" cx="64" cy="62" r="28" />
      <path className="bone-line" d="M64 44a18 18 0 1 0 .1 0M28 34L36 28V54" />
    </>
  ),
  can: (
    <>
      <path className="metal" d="M16 34C16 24 84 24 84 34V80C84 92 16 92 16 80Z" />
      <path className="bone-line" d="M16 34C16 44 84 44 84 34M16 48C24 56 76 56 84 48M16 68C24 76 76 76 84 68" />
      <path className="metal" d="M24 28C22 10 40 2 62 6 80 8 88 16 84 30 66 18 42 18 24 28Z" />
    </>
  ),
  battery: (
    <>
      <path className="metal" d="M8 32H82V68H8ZM82 42H92V58H82Z" />
      <path className="bone-line" d="M56 32V68M18 50H30M64 50H76M70 44V56" />
    </>
  ),
  fork: (
    <path className="metal" d="M44 96V58C32 54 28 46 28 34V6H34V34H40V6H46V34H54V6H60V34H66V6H72V34C72 46 68 54 56 58V96Z" />
  ),
  spring: (
    <path className="wire" d="M12 74C4 40 28 14 34 42S14 88 22 62 48 16 50 44 32 88 40 62 66 16 68 44 50 88 58 62 88 18 90 60" />
  ),
  mouse: (
    <>
      <path className="metal" d="M10 66C12 40 34 28 56 32 74 34 88 50 90 66Z" />
      <circle className="metal" cx="58" cy="28" r="11" />
      <circle className="hole" cx="78" cy="54" r="3" />
      <path className="wire" d="M10 64C-2 60 0 42 12 36" />
      <circle className="metal" cx="32" cy="70" r="9" />
      <circle className="metal" cx="70" cy="70" r="9" />
      <path className="bone-line" d="M44 40V24M36 24H52" />
    </>
  ),
  parcel: (
    <>
      <path className="metal" d="M12 34H88V90H12Z" />
      <path className="bone-line" d="M12 56H88M50 34V90" />
      <path className="wire" d="M50 34C36 34 22 26 26 16S46 14 50 34ZM50 34C64 34 78 26 74 16S54 14 50 34Z" />
    </>
  ),
  bug: (
    <>
      <path className="metal" d="M50 34C68 34 76 50 74 66 72 82 62 92 50 92S28 82 26 66C24 50 32 34 50 34Z" />
      <path className="metal" d="M36 30C36 18 64 18 64 30 64 36 36 36 36 30Z" />
      <path className="bone-line" d="M50 36V90M27 50L10 40M26 64H6M30 78L14 90M73 50L90 40M74 64H94M70 78L86 90M42 20L32 6M58 20L68 6" />
    </>
  ),
  plug: (
    <>
      <path className="metal" d="M28 40H72V58C72 70 62 78 50 78S28 70 28 58ZM36 14H44V40H36ZM56 14H64V40H56Z" />
      <path className="wire" d="M50 78C50 98 24 88 14 98" />
    </>
  ),
  knife: (
    <>
      <path className="metal" d="M14 60H86C94 60 94 80 86 80H14C6 80 6 60 14 60Z" />
      <path className="metal" d="M18 60C22 38 34 22 56 10L60 18 34 60ZM84 60L90 26C78 30 70 42 68 60Z" />
      <circle className="hole" cx="20" cy="70" r="3.5" />
      <circle className="hole" cx="80" cy="70" r="3.5" />
    </>
  ),
};

type Name = keyof typeof OBJECTS;

const BY_SECTION: Record<string, Name> = {
  "a-first-program": "fish",
  printing: "bell",
  values: "coins",
  variables: "can",
  operators: "battery",
  conditions: "fork",
  loops: "spring",
  pawctions: "mouse",
  pawckages: "parcel",
  errors: "bug",
  "the-command-line": "plug",
  "standard-library": "knife",
};

/** Sections this file has never heard of still get something. */
function pick(section: string): Name {
  const names = Object.keys(OBJECTS) as Name[];
  const sum = [...section].reduce((total, letter) => total + letter.charCodeAt(0), 0);
  return BY_SECTION[section] ?? names[sum % names.length];
}

export function Swallowed({ section }: { section: string }) {
  return (
    <svg className="swallowed" viewBox="0 0 100 100" aria-hidden="true">
      {OBJECTS[pick(section)]}
    </svg>
  );
}
