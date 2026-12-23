import { RotateCw, Sun, TriangleAlert } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";

interface Props {
  /** Adres widoku. Gdy się zmienia, błąd znika: inny widok zaczyna z czystą kartą. */
  resetKey: string;
  /** Co pokazać zamiast widoku, który zawiódł; dostaje „spróbuj ponownie”. */
  fallback(retry: () => void): ReactNode;
  children: ReactNode;
}

interface State {
  failed: boolean;
  key: string;
}

/**
 * Błąd przy rysowaniu jednego widoku nie może zostawić pustej strony: zamiast widoku pojawia się
 * wyjaśnienie z drogą wyjścia, a reszta aplikacji (pasek, komunikaty, synchronizacja) działa dalej.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, key: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.key ? null : { failed: false, key: props.resetKey };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error("Skryba: widok nie dał się wyświetlić.", error, info.componentStack);
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback(() => this.setState({ failed: false })) : this.props.children;
  }
}

/**
 * Wyjaśnienie zamiast całej aplikacji: zawiodło coś poza widokami (pasek, zakładki, okno zapisku),
 * więc nie ma dokąd odesłać. Synchronizacja działa niezależnie od tego, co widać na ekranie.
 */
export function AppFailed({ retry }: { retry(): void }) {
  return (
    <div className="flex h-dvh items-center justify-center p-6">
      <Empty role="alert">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <TriangleAlert />
          </EmptyMedia>
          <EmptyTitle>Skryba nie dała się wyświetlić</EmptyTitle>
          <EmptyDescription>Coś zawiodło przy rysowaniu aplikacji. To, co zapisane, jest bezpieczne, a zmiany z tego urządzenia czekają w jego pamięci. Spróbuj jeszcze raz; jeśli to nie pomoże, zamknij i otwórz aplikację ponownie.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button onClick={retry}>
            <RotateCw /> Spróbuj ponownie
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}

/** Wyjaśnienie zamiast widoku, który zawiódł. Bez `home` (zawiodła sama strona Dziś) zostaje tylko ponowna próba. */
export function ViewFailed({ title = "Ten widok nie dał się wyświetlić", retry, home }: { title?: string; retry(): void; home?: () => void }) {
  return (
    <Empty className="h-full" role="alert">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <TriangleAlert />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>Coś w nim zawiodło. Reszta aplikacji działa, a to, co zapisane, jest bezpieczne.{home ? " Spróbuj jeszcze raz albo wróć do Dziś." : " Spróbuj jeszcze raz."}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row flex-wrap justify-center">
        <Button onClick={retry}>
          <RotateCw /> Spróbuj ponownie
        </Button>
        {home && (
          <Button variant="outline" onClick={home}>
            <Sun /> Wróć do Dziś
          </Button>
        )}
      </EmptyContent>
    </Empty>
  );
}
