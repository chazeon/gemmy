// The inspector dock: the column on the right of the page that holds the View section (on every tab) and the style sections of
// a structure tab (Cell, Atoms, Bonds and Shapes). On a wide screen it is the stock Sidebar (app/react/ui/sidebar.tsx); on a
// phone it is a bottom sheet, opened by the customize button (app/react/customize-button.tsx), with the same sections. The
// picked object's details are the details card's (app/react/selection-card.tsx), and the edge tab opens the dock on a wide screen
// (app/react/inspector-toggle.tsx). Its open state is view/page/panels.ts's (inspector). It has no title bar and no close button: the same
// tab or button shuts it.
import { X } from "lucide-react";
import { useEffect } from "react";
import { useIsMobile } from "@/app/hooks/use-mobile";
import { chooseAtomsTab } from "@/app/react/style-panel/atoms-tab";
import { panelFacts } from "@/app/react/style-panel/panel-facts";
import { Card } from "@/app/react/ui/card";
import { Sidebar, SidebarContent, SidebarGroup } from "@/app/react/ui/sidebar";
import { picks } from "@/app/stage/picking";
import { activeModel, compiling, type StructureModel } from "@/app/tab/structure-model";
import { pickedStyle } from "@/app/tab/style-pick";
import { editShown } from "@/app/tab/tab-runtime";
import { resolvedPeriodic } from "@/build/config/config";
import { keepCenteredOf, wholeMoleculesOf } from "@/build/config/config-kind";
import { note } from "@/view/page/message";
import { clearSectionFocus, inspector, revealFolder, toggleInspector } from "@/view/page/panels";
import { playback } from "@/view/playback/model";
import { ICON_SMALL } from "../icons";
import { CellSection } from "../style-panel/cell";
import { type SectionProps } from "../style-panel/props";
import { AtomsSection, BondsSection, MotionSection, ShapesSection } from "../style-panel/sections";
import { revealStyle } from "../style-panel/style-reveal";
import { styleTargetOf } from "../style-panel/style-target";
import { ViewSection } from "../style-panel/view-section";
import { TipButton } from "../tip";
import { useSignal } from "../use-signal";
import { DOCK_NOTE } from "./contract";

export function Inspector() {
  const { focus, open } = useSignal(inspector);
  const model = useSignal(activeModel);
  // The dock reacts to a pick (app/stage/picking.ts), not to the readout: the readout changes on playback and on a live refresh.
  const pick = useSignal(picks);
  // The dock says while a changed config is compiling (app/tab/structure-model.ts): the browser test waits for it to end.
  const busy = useSignal(compiling);
  // A click on an object shows the open dock the style it uses (style-target.ts): its section opens and its folder is
  // revealed and flashed. A shut dock stays shut, and a deselect (none) does nothing to the folders. Only a pick does this:
  // a count of none yet (no pick since the page loaded) is nothing to show.
  useEffect(() => {
    if (pick === 0) return;
    const model = activeModel.value;
    if (model === null || !inspector.value.open) return;
    const style = pickedStyle();
    if (style === null) return;
    const target = styleTargetOf(style, model.config.value);
    if (target === null) return;
    revealFolder(target.section);
    // The folder may be on the other tab: all three sections switch to it, then it opens (the sections without tabs ignore this).
    chooseAtomsTab(target.tab);
    revealStyle(target);
  }, [pick]);
  // A section the dock was opened at that is not on this tab is not on the page: the request is dropped here.
  useEffect(() => {
    if (focus !== null) clearSectionFocus();
  }, [focus]);
  const phone = useIsMobile();
  const sections = (
    <>
      <SidebarGroup>
        <ViewSection />
      </SidebarGroup>
      {model === null ? (
        <SidebarGroup>
          <p className={DOCK_NOTE}>Open a structure file to style it.</p>
        </SidebarGroup>
      ) : (
        <StructureSections model={model} />
      )}
    </>
  );
  // On a phone the dock is the page's bottom sheet: it is there while open and gone when shut (no slide). Its close button shuts
  // it, as the edge tab does on a wide screen (its focus goes back to the customize button, view/page/panels.ts).
  if (phone) {
    if (!open) return null;
    return (
      <Card
        id="inspector"
        role="complementary"
        tabIndex={-1}
        aria-label="Style panel"
        data-compiling={busy || undefined}
        className="sheet min-h-0 gap-0 py-0 outline-none no-scene:hidden"
      >
        <div className="flex justify-end px-3 pt-2">
          <TipButton
            variant="ghost"
            size="icon-xs"
            aria-label="Close the style panel"
            tip="Close the style panel"
            onClick={toggleInspector}
          >
            <X {...ICON_SMALL} />
          </TipButton>
        </div>
        <div
          data-dock-scroll
          className="min-h-0 flex-1 touch-pan-y overflow-y-auto pt-2 pb-3 [scrollbar-gutter:stable]"
        >
          {sections}
        </div>
      </Card>
    );
  }
  // The stock Sidebar (app/react/ui/sidebar.tsx) keeps its content mounted and slides it off-canvas when shut; its open state
  // is the inspector signal (the provider in app/react/overlay.tsx). The edge tab is its one toggle (docs/ui.md).
  return (
    <Sidebar
      side="right"
      variant="sidebar"
      id="inspector"
      role="complementary"
      tabIndex={-1}
      aria-label="Style panel"
      data-compiling={busy || undefined}
      className="no-scene:hidden"
    >
      <SidebarContent data-dock-scroll className="pt-2 pb-3 [scrollbar-gutter:stable]">
        {sections}
      </SidebarContent>
    </Sidebar>
  );
}

// The sections of a structure tab, after the View, each with the config the panel edits: a change goes to the shown tab's runtime
// (app/tab/tab-runtime.ts editShown), which recompiles it. Each section draws its own frame (DockSection).
function StructureSections({ model }: { model: StructureModel }) {
  const config = useSignal(model.config);
  const facts = panelFacts(model);
  // The Motion section is on the dock while a trajectory is on show (the player's store, view/playback/model.ts).
  const trajectory = useSignal(playback.hasTrajectory);
  const props: SectionProps = {
    config,
    periodic: resolvedPeriodic(config.cell, model.structure.pbc),
    madeUp: model.structure.madeUpCorner !== null,
    whole: wholeMoleculesOf(config, model.structure),
    centered: keepCenteredOf(config, model.structure),
    names: facts.names,
    distances: facts.distances,
    partial: facts.partial,
    onChange: editShown,
    onError: (message) => note({ title: "The change was not applied", detail: message, kind: "error" }),
  };
  return (
    <>
      <SidebarGroup>
        <CellSection {...props} />
      </SidebarGroup>
      <SidebarGroup>
        <AtomsSection {...props} />
      </SidebarGroup>
      <SidebarGroup>
        <BondsSection {...props} />
      </SidebarGroup>
      <SidebarGroup>
        <ShapesSection {...props} />
      </SidebarGroup>
      {trajectory && (
        <SidebarGroup>
          <MotionSection {...props} />
        </SidebarGroup>
      )}
    </>
  );
}
