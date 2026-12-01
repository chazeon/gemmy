// The start screen's cards: the Open card and the type map form share one frame (its width, its padding, its title and
// its description). The card is a labeled group, so a screen reader names it and reads what it is for. A card that asks
// something passes its actions as `footer`: a band under the content (shadcn's CardFooter, a hairline and a muted ground).
import { type ReactNode, useId } from "react";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";

// The stock Card frame (its border and shadow-sm); only the width is ours.
const CARD_CLASS = "w-full";

export function HomeCard({
  title,
  description,
  testId,
  footer,
  children,
}: {
  title: string;
  description: string;
  testId?: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const descriptionId = useId();
  return (
    <Card
      role="group"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      data-testid={testId}
      // With a footer the band runs flush to the card's rounded bottom edge: no bottom padding, clipped to the corners.
      className={footer === undefined ? CARD_CLASS : `${CARD_CLASS} gap-4 pb-0 overflow-hidden`}
    >
      <CardHeader>
        <CardTitle id={titleId}>{title}</CardTitle>
        <CardDescription id={descriptionId}>{description}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">{children}</CardContent>
      {/* These three classes are the one deliberate deviation from the stock CardFooter: a muted band, even padding. */}
      {footer !== undefined && (
        <CardFooter className="border-t bg-muted/50 py-3 [.border-t]:pt-3 justify-between">{footer}</CardFooter>
      )}
    </Card>
  );
}
