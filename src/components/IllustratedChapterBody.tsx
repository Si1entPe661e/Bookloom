import { Fragment, type ReactNode } from "react";
import type { Chapter, Project, Workspace } from "../core/model";
import type { Illustration } from "../core/media-schema";
import { chapterIllustrations, illustrationReady } from "../core/media";
import { hasSourceIndent } from "../core/templates";
import AssetImage from "./AssetImage";

export default function IllustratedChapterBody({
  project,
  chapter,
  assetBytes,
  visibleBlocks,
  renderText,
  reader = false,
}: {
  project: Project;
  chapter: Chapter;
  assetBytes: Workspace["assetBytes"];
  visibleBlocks: number;
  renderText?: (text: string, blockId: string) => ReactNode;
  reader?: boolean;
}) {
  const positions = new Map<string, Illustration[]>();
  for (const item of chapterIllustrations(project, chapter.id)) {
    const key = `${item.position.blockId || "chapter"}:${item.position.edge}`;
    positions.set(key, [...(positions.get(key) || []), item]);
  }
  const figures = (key: string) =>
    positions.get(key)?.map((item) => {
      const asset = project.assets.find((asset) => asset.id === item.assetId);
      if (!asset || !illustrationReady(project, item))
        return (
          <div className="pending-illustration" key={item.id}>
            待审阅插图
          </div>
        );
      return (
        <figure className="book-illustration" key={item.id}>
          <AssetImage
            asset={asset}
            bytes={assetBytes?.[asset.id]}
            alt={item.alt || "插图"}
          />
          {item.caption && <figcaption>{item.caption}</figcaption>}
        </figure>
      );
    });
  return (
    <>
      {figures("chapter:before")}
      {chapter.blocks.slice(0, visibleBlocks).map((block) => (
        <Fragment key={block.id}>
          {figures(`${block.id}:before`)}
          {block.kind === "heading" ? (
            <h3 data-reader-block={reader ? block.id : undefined}>
              {renderText ? renderText(block.text, block.id) : block.text}
            </h3>
          ) : (
            <p
              data-reader-block={reader ? block.id : undefined}
              className={`${block.kind} ${hasSourceIndent(block.text) ? "source-indent" : ""}`}
            >
              {renderText ? renderText(block.text, block.id) : block.text}
            </p>
          )}
          {figures(`${block.id}:after`)}
        </Fragment>
      ))}
      {visibleBlocks >= chapter.blocks.length && figures("chapter:after")}
    </>
  );
}
