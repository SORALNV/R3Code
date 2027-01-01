import {
  closestCenter,
  DndContext,
  DragOverlay,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { GripVerticalIcon } from "lucide-react";
import { memo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { updateClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { usePortalContainer } from "../ui/portal-container";
import { THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS } from "../chat/threadDetailsPanelStyles";
import { THREAD_DETAILS_BLOCKS, type ThreadDetailsBlockId } from "../chat/threadDetailsItems";
import { CollapsibleThreadDetailsSection } from "./CollapsibleThreadDetailsSection";
import {
  detailsSections,
  moveBlockBetweenSections,
  setSectionCollapsed,
  type DetailsSection,
} from "./threadDetailsSections.logic";

type Block = (typeof THREAD_DETAILS_BLOCKS)[number];
type SectionWithBlocks = Omit<DetailsSection, "blocks"> & { readonly blocks: readonly Block[] };

const SECTION_PREFIX = "section:";
const CollapsedSections = Schema.Array(Schema.String);
const NO_COLLAPSED: ReadonlyArray<string> = [];

// A new items array re-renders every grip through the sortable context, and the card renders
// often, so each list of ids is reused while it stays the same.
const idsByKey = new Map<string, string[]>();
function sameIdsAsBefore(ids: string[]) {
  const key = ids.join(",");
  const known = idsByKey.get(key);
  if (known) return known;
  if (idsByKey.size > 64) idsByKey.clear();
  idsByKey.set(key, ids);
  return ids;
}

/** Renders the card's blocks in titled, collapsible sections; sections and rows reorder by drag. */
export function ThreadDetailsSections(props: {
  readonly order: ReadonlyArray<ThreadDetailsBlockId>;
  readonly blocks: Readonly<Record<ThreadDetailsBlockId, ReactNode>>;
  readonly summaries?: Readonly<Record<string, ReactNode | undefined>> | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const portalContainer = usePortalContainer();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const listRef = useRef<HTMLDivElement>(null);
  const [hiddenWhileDragging, setHiddenWhileDragging] = useState<ReadonlySet<string>>(new Set());
  const [dragged, setDragged] = useState<{ readonly label: string } | null>(null);
  const [collapsed, setCollapsed] = useLocalStorage(
    "r3code:thread-details:collapsed-sections",
    NO_COLLAPSED,
    CollapsedSections,
  );
  const sections: SectionWithBlocks[] = detailsSections(
    props.order.filter((id) => props.blocks[id] !== null),
  ).map((section) => ({
    ...section,
    blocks: section.blocks.map((id) => THREAD_DETAILS_BLOCKS.find((block) => block.id === id)!),
  }));
  // A block that renders nothing is hidden by CSS. Left in the list, its zero-size box throws
  // its neighbors' drag offsets off the card, so a drag skips it. Content can come and go mid-drag.
  const syncHiddenBlocks = () => {
    const blocks = listRef.current?.querySelectorAll<HTMLElement>("[data-thread-details-block-id]");
    const hidden = [...(blocks ?? [])]
      .filter((block) => block.getClientRects().length === 0)
      .map((block) => block.dataset.threadDetailsBlockId!);
    setHiddenWhileDragging((current) =>
      current.size === hidden.length && hidden.every((id) => current.has(id))
        ? current
        : new Set(hidden),
    );
  };
  const blockIdFor = (id: string | number): ThreadDetailsBlockId | null => {
    if (typeof id !== "string") return null;
    if (id.startsWith(SECTION_PREFIX)) {
      const section = sections.find((entry) => `${SECTION_PREFIX}${entry.id}` === id);
      return section?.blocks[0]?.id ?? null;
    }
    return THREAD_DETAILS_BLOCKS.some((block) => block.id === id)
      ? (id as ThreadDetailsBlockId)
      : null;
  };
  const blockName = (id: string | number): string => {
    if (typeof id === "string" && id.startsWith(SECTION_PREFIX)) {
      const section = sections.find((entry) => `${SECTION_PREFIX}${entry.id}` === id);
      return section?.title ? m(section.title) : id;
    }
    const block = THREAD_DETAILS_BLOCKS.find((candidate) => candidate.id === id);
    return block ? m(block.label) : String(id);
  };
  const handleDragEnd = (event: DragEndEvent) => {
    setHiddenWhileDragging(new Set());
    setDragged(null);
    if (event.over === null || event.active.id === event.over.id) return;
    const activeId = String(event.active.id);
    const overId = String(event.over.id);
    const activeBlock = blockIdFor(activeId);
    const overBlock = blockIdFor(overId);
    if (activeBlock === null || overBlock === null || activeBlock === overBlock) return;
    const activeSection = sections.find((section) =>
      section.blocks.some((block) => block.id === activeBlock),
    );
    const overSection = sections.find((section) =>
      section.blocks.some((block) => block.id === overBlock),
    );
    if (
      activeSection !== undefined &&
      activeSection.id === overSection?.id &&
      (activeId.startsWith(SECTION_PREFIX) || overId.startsWith(SECTION_PREFIX))
    ) {
      return;
    }
    updateClientSettings({
      threadDetailsOrder: moveBlockBetweenSections(props.order, activeBlock, overBlock),
    });
  };
  const sortableIds = sameIdsAsBefore(
    [
      ...sections.flatMap((section) =>
        section.title === null ? [] : [`${SECTION_PREFIX}${section.id}`],
      ),
      ...sections.flatMap((section) => section.blocks.map((block) => block.id)),
    ].filter((id) => id.startsWith(SECTION_PREFIX) || !hiddenWhileDragging.has(id)),
  );

  return (
    <DndContext
      sensors={sensors}
      accessibility={{
        screenReaderInstructions: {
          draggable: gt`To pick up a block, press Space or Enter. Use the arrow keys to move it, Space or Enter to drop it, and Escape to cancel.`,
        },
        announcements: {
          onDragStart: ({ active }) => gt`Picked up ${{ item: blockName(active.id) }}.`,
          // dnd-kit calls this only when the target changes, so moving within one stays quiet.
          onDragOver: ({ active, over }) =>
            over === null
              ? undefined
              : over.id === active.id
                ? gt`${{ item: blockName(active.id) }} is back in its place.`
                : gt`${{ item: blockName(active.id) }} is over ${{ target: blockName(over.id) }}.`,
          onDragMove: () => undefined,
          onDragEnd: ({ active, over }) =>
            over === null || over.id === active.id
              ? gt`Put ${{ item: blockName(active.id) }} back.`
              : gt`Dropped ${{ item: blockName(active.id) }} at ${{ target: blockName(over.id) }}.`,
          onDragCancel: ({ active }) => gt`Put ${{ item: blockName(active.id) }} back.`,
        },
      }}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis, restrictToFirstScrollableAncestor]}
      onDragStart={(event) => {
        syncHiddenBlocks();
        setDragged({ label: blockName(event.active.id) });
      }}
      onDragMove={syncHiddenBlocks}
      onDragEnd={handleDragEnd}
      onDragCancel={() => {
        setHiddenWhileDragging(new Set());
        setDragged(null);
      }}
    >
      <SortableContext
        items={sortableIds}
        // Blocks stay put while dragging: sections, padding and dividers regroup on drop, which
        // shifting blocks across sections cannot show. A line marks where the block lands.
        strategy={() => null}
      >
        <div ref={listRef} className="contents">
          {sections.map((section) => {
            const rows = section.blocks.map((block) => (
              // Plain DOM around the block: a wrapper component would re-render with every card render,
              // since the block's content is a new element each time. Only the grip uses the drag state.
              <div
                key={block.id}
                data-thread-details-block-id={block.id}
                className="group/block relative has-[>div:last-child:empty]:hidden has-[>button[data-dragging]]:opacity-40"
              >
                <BlockGrip
                  block={block}
                  inset={section.title === null ? "section" : "row"}
                  disabled={hiddenWhileDragging.has(block.id)}
                />
                <div data-thread-details-block>{props.blocks[block.id]}</div>
              </div>
            ));
            if (section.title === null) {
              return (
                <div
                  key={section.id}
                  data-thread-details-unit
                  // A unit hides when its blocks render nothing.
                  // `:not(:empty)` instead of `>*` makes WebKit restyle the page for each added icon.
                  className="not-has-[[data-thread-details-block]>*]:hidden"
                >
                  {rows}
                </div>
              );
            }
            return (
              <SortableSection
                key={section.id}
                section={section}
                title={m(section.title)}
                summary={props.summaries?.[section.id] ?? null}
                open={!collapsed.includes(section.id)}
                onOpenChange={(open) =>
                  setCollapsed((current) => setSectionCollapsed(current, section.id, !open))
                }
              >
                {rows}
              </SortableSection>
            );
          })}
        </div>
      </SortableContext>
      {/* The popover positions with a transform, which would offset a fixed overlay inside it. */}
      {createPortal(
        <DragOverlay dropAnimation={null} zIndex={100} modifiers={[restrictToVerticalAxis]}>
          {dragged ? (
            <div
              className={cn(
                THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS,
                "flex w-fit items-center border-border/65 bg-popover shadow-md",
              )}
            >
              <GripVerticalIcon className="size-3 text-muted-foreground" aria-hidden />
              {dragged.label}
            </div>
          ) : null}
        </DragOverlay>,
        portalContainer ?? document.body,
      )}
    </DndContext>
  );
}

const SortableSection = memo(function SortableSection(props: {
  readonly section: SectionWithBlocks;
  readonly title: string;
  readonly summary: ReactNode;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const sortableId = `${SECTION_PREFIX}${props.section.id}`;
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    isDragging,
    isOver,
    index,
    activeIndex,
  } = useSortable({ id: sortableId });
  return (
    <div
      ref={setNodeRef}
      data-thread-details-unit
      data-thread-details-section={props.section.id}
      className="relative not-has-[[data-thread-details-block]>*]:hidden"
    >
      {isOver && !isDragging ? (
        <div
          data-thread-details-drop-line
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-x-2 z-10 h-0.5 rounded-full bg-primary",
            activeIndex < index ? "-bottom-px" : "-top-px",
          )}
        />
      ) : null}
      <CollapsibleThreadDetailsSection
        id={props.section.id}
        headingId={`thread-details-${props.section.id}-heading`}
        title={props.title}
        summary={props.summary}
        open={props.open}
        onOpenChange={props.onOpenChange}
        dragHandle={
          <button
            type="button"
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            data-dragging={isDragging || undefined}
            aria-label={gt`Move ${{ name: props.title }}`}
            className="flex h-8 w-2.5 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-muted-foreground/70 opacity-0 outline-none hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover/section:opacity-100 active:cursor-grabbing pointer-coarse:hidden"
          >
            <GripVerticalIcon className="size-3" aria-hidden />
          </button>
        }
      >
        <div className="flex flex-col">{props.children}</div>
      </CollapsibleThreadDetailsSection>
    </div>
  );
});

// Memoized: grips are built in a loop, where the compiler cannot cache their elements.
const BlockGrip = memo(function BlockGrip(props: {
  readonly block: Block;
  readonly inset: "section" | "row";
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    isDragging,
    isOver,
    index,
    activeIndex,
  } = useSortable({
    id: props.block.id,
    disabled: { draggable: props.disabled, droppable: props.disabled },
  });
  return (
    <>
      {isOver && !isDragging ? (
        <div
          data-thread-details-drop-line
          aria-hidden
          // A block moved down lands after its target, and one moved up lands before it.
          className={cn(
            "pointer-events-none absolute inset-x-2 z-10 h-0.5 rounded-full bg-primary",
            activeIndex < index ? "-bottom-px" : "-top-px",
          )}
        />
      ) : null}
      <button
        type="button"
        ref={(node) => {
          setActivatorNodeRef(node);
          // The block moves as a whole, so the sortable node is the block around the grip.
          setNodeRef(node?.parentElement ?? null);
        }}
        data-dragging={isDragging || undefined}
        // Inline: the grip must stay out of flow even without styles, or it skews the card's measured height.
        style={{ position: "absolute" }}
        {...attributes}
        {...listeners}
        aria-label={gt`Move ${{ name: m(props.block.label) }}`}
        className={cn(
          "z-10 flex h-8 w-2.5 cursor-grab touch-none items-center justify-center rounded-sm text-muted-foreground/70 opacity-0 outline-none hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover/block:opacity-100 active:cursor-grabbing pointer-coarse:hidden",
          // J3: in the row gutter, just before its icon.
          props.inset === "section" ? "start-2.5 top-0.5" : "start-0 top-0",
          isDragging && "opacity-100",
        )}
      >
        <GripVerticalIcon className="size-3" aria-hidden />
      </button>
    </>
  );
});
