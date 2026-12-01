// The element color schemes the page offers, in the dropdown's order (after Auto). A scheme is one JSON file in src/gemmy/schemes/ (the
// Python compile reads the same files): {"id", "name", "description", "source", "colors": {symbol: "#rrggbb"}}, where the name is what the dropdown
// shows, the description is one line, and the source says where the colors came from and under what license. The
// themes are derived by scripts/gen_themes.py; VESTA and Jmol by scripts/gen_element_styles.py. To add a theme: write
// its file here, import it, and add it to SCHEMES. The radii are shared by every scheme (src/gemmy/element_radii.json).
import cvd from "../../../../src/gemmy/schemes/cvd.json";
import dark from "../../../../src/gemmy/schemes/dark.json";
import hokusai from "../../../../src/gemmy/schemes/hokusai.json";
import jmol from "../../../../src/gemmy/schemes/jmol.json";
import klimt from "../../../../src/gemmy/schemes/klimt.json";
import midcentury from "../../../../src/gemmy/schemes/midcentury.json";
import modern from "../../../../src/gemmy/schemes/modern.json";
import nippon from "../../../../src/gemmy/schemes/nippon.json";
import opencolor from "../../../../src/gemmy/schemes/opencolor.json";
import pastel from "../../../../src/gemmy/schemes/pastel.json";
import print from "../../../../src/gemmy/schemes/print.json";
import renoir from "../../../../src/gemmy/schemes/renoir.json";
import tailwind from "../../../../src/gemmy/schemes/tailwind.json";
import vangogh from "../../../../src/gemmy/schemes/vangogh.json";
import vesta from "../../../../src/gemmy/schemes/vesta.json";
import watercolor from "../../../../src/gemmy/schemes/watercolor.json";
import zhongguo from "../../../../src/gemmy/schemes/zhongguo.json";

export interface SchemeFile {
  id: string;
  name: string;
  description: string;
  source: string;
  colors: Record<string, string>;
}

export const SCHEMES: readonly SchemeFile[] = [
  vesta,
  jmol,
  modern,
  tailwind,
  print,
  dark,
  pastel,
  watercolor,
  midcentury,
  opencolor,
  cvd,
  nippon,
  zhongguo,
  hokusai,
  klimt,
  vangogh,
  renoir,
];
