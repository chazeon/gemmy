// The element rule, one definition for the page: which element a species label names. A test holds the symbol list to
// ASE's chemical symbols (test_ts_config.py).

// ase.data.chemical_symbols: index 0 is the dummy element X, and index z the element of atomic number z.
const SYMBOL_TEXT =
  "X H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br " +
  "Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er " +
  "Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md " +
  "No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og";
export const CHEMICAL_SYMBOLS: readonly string[] = SYMBOL_TEXT.split(" ");

// ase.data.atomic_masses (u), by atomic number: index 0 is the dummy element, which has no mass of its own here (the same
// table readers/typemap.py's element_by_mass searches; test_ts_config.py holds them equal).
const MASS_TEXT =
  "1.0 1.008 4.002602 6.94 9.0121831 10.81 12.011 14.007 15.999 18.998403163 20.1797 22.98976928 24.305 " +
  "26.9815385 28.085 30.973761998 32.06 35.45 39.948 39.0983 40.078 44.955908 47.867 50.9415 51.9961 " +
  "54.938044 55.845 58.933194 58.6934 63.546 65.38 69.723 72.63 74.921595 78.971 79.904 83.798 85.4678 87.62 " +
  "88.90584 91.224 92.90637 95.95 97.90721 101.07 102.9055 106.42 107.8682 112.414 114.818 118.71 121.76 " +
  "127.6 126.90447 131.293 132.90545196 137.327 138.90547 140.116 140.90766 144.242 144.91276 150.36 151.964 " +
  "157.25 158.92535 162.5 164.93033 167.259 168.93422 173.054 174.9668 178.49 180.94788 183.84 186.207 190.23 " +
  "192.217 195.084 196.966569 200.592 204.38 207.2 208.9804 208.98243 209.98715 222.01758 223.01974 226.02541 " +
  "227.02775 232.0377 231.03588 238.02891 237.04817 244.06421 243.06138 247.07035 247.07031 251.07959 252.083 " +
  "257.09511 258.09843 259.101 262.11 267.122 268.126 271.134 270.133 269.1338 278.156 281.165 281.166 " +
  "285.177 286.182 289.19 289.194 293.204 293.208 294.214";
const ATOMIC_MASSES: readonly number[] = MASS_TEXT.split(" ").map(Number);

// R13: a mass within this many u of an element's mass names that element.
const MASS_TOLERANCE = 0.1;

// The one element whose mass is within MASS_TOLERANCE of `mass`, or undefined when no element or several are. The twin of
// element_by_mass in src/gemmy/readers/typemap.py.
export function elementByMass(mass: number): string | undefined {
  const named: string[] = [];
  for (let z = 1; z < ATOMIC_MASSES.length; z++) {
    if (Math.abs(ATOMIC_MASSES[z] - mass) <= MASS_TOLERANCE) named.push(CHEMICAL_SYMBOLS[z]);
  }
  return named.length === 1 ? named[0] : undefined;
}

// The names of the elements, by symbol ("Zn" is Zinc), for a picker that searches by name. Index 0 is the dummy element.
const NAME_TEXT =
  "Unknown Hydrogen Helium Lithium Beryllium Boron Carbon Nitrogen Oxygen Fluorine Neon Sodium Magnesium Aluminum Silicon Phosphorus Sulfur Chlorine Argon Potassium Calcium Scandium Titanium Vanadium Chromium Manganese Iron Cobalt Nickel Copper Zinc Gallium Germanium Arsenic Selenium Bromine Krypton Rubidium Strontium Yttrium Zirconium Niobium Molybdenum Technetium Ruthenium Rhodium Palladium Silver Cadmium Indium Tin Antimony Tellurium Iodine Xenon Cesium Barium Lanthanum Cerium Praseodymium Neodymium Promethium Samarium Europium Gadolinium Terbium Dysprosium Holmium Erbium Thulium Ytterbium Lutetium Hafnium Tantalum Tungsten Rhenium Osmium Iridium Platinum Gold Mercury Thallium Lead Bismuth Polonium Astatine Radon Francium Radium Actinium Thorium Protactinium Uranium Neptunium Plutonium Americium Curium Berkelium Californium Einsteinium Fermium Mendelevium Nobelium Lawrencium Rutherfordium Dubnium Seaborgium Bohrium Hassium Meitnerium Darmstadtium Roentgenium Copernicium Nihonium Flerovium Moscovium Livermorium Tennessine Oganesson";
export const ELEMENT_NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  NAME_TEXT.split(" ").map((name, z) => [CHEMICAL_SYMBOLS[z], name]),
);

// The dummy element: a LAMMPS type that the map and the file do not resolve. It has no radius and no bonds.
export const DUMMY_ELEMENT = "X";

const ELEMENT_SET: ReadonlySet<string> = new Set(CHEMICAL_SYMBOLS);
const ATOMIC_NUMBERS: ReadonlyMap<string, number> = new Map(CHEMICAL_SYMBOLS.map((symbol, z) => [symbol, z]));

// The atomic number of an element symbol (X is 0), or -1 for a name that is not an element.
export function atomicNumber(symbol: string): number {
  return ATOMIC_NUMBERS.get(symbol) ?? -1;
}

// The chemical symbol a text spells in any case ("ca" is Ca), or undefined when it spells none. The twin of element_symbol in
// src/gemmy/elements.py.
export function elementSymbol(text: string): string | undefined {
  const symbol = text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
  return ELEMENT_SET.has(symbol) ? symbol : undefined;
}

// The two letters that stand for hydrogen isotopes, which name hydrogen.
const ISOTOPE_ELEMENTS: Readonly<Record<string, string>> = { D: "H", T: "H" };

// The element a label names, or undefined when it names none. The leading letters decide: two letters name an element
// first when they spell one in any case (`fe` is Fe), else the first letter does (`Hx` is H, `Xc` is the dummy X), and D
// and T are hydrogen. So `Fe1`, `Fe_pv`, `fe` and `O2-` name an element, while `Qq`, `Fee` and `1` name none.
export function elementOfLabel(label: string): string | undefined {
  const head = /^[A-Za-z]*/.exec(label)?.[0] ?? "";
  if (head.length < 1 || head.length > 2) return undefined;
  const pair = head.charAt(0).toUpperCase() + head.slice(1).toLowerCase();
  if (head.length === 2 && ELEMENT_SET.has(pair)) return pair;
  const first = head.charAt(0).toUpperCase();
  if (Object.hasOwn(ISOTOPE_ELEMENTS, first)) return ISOTOPE_ELEMENTS[first];
  return ELEMENT_SET.has(first) ? first : undefined;
}

// Whether a label names an element (elementOfLabel finds one).
export function isElementLabel(label: string): boolean {
  return elementOfLabel(label) !== undefined;
}
