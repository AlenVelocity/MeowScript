import { Inked } from "@/sheet/Inked";

/** A section of the reference starts with its name in the lines, and somewhere for the cat to lie. */
export function DocsHeading({ id, children }: { id: string; children: string }) {
  return (
    <div className="docs-heading">
      <Inked as="h2" id={id} stretch="condensed">
        {children}
      </Inked>
      <i className="spot" data-spot="loaf" />
    </div>
  );
}
