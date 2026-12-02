/**
 * Pone el cursor en un campo. Si el elemento no es un control (p. ej. `<app-tes-campo-fecha>`, que envuelve
 * su casilla), se enfoca el primer control de adentro: enfocar el componente en sí no hace nada.
 */
export function enfocarCampo(elemento: HTMLElement | null | undefined): void {
  if (!elemento) return;
  const objetivo = elemento.matches('input, select, textarea, button')
    ? elemento
    : elemento.querySelector<HTMLElement>('input, select, textarea');
  objetivo?.focus();
}
