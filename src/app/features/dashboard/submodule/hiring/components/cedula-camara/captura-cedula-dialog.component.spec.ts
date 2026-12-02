import { aArchivo } from './captura-cedula-dialog.component';

/** "Usar estas fotos" (2026-11-04): la foto se vuelve archivo SIN fetch (la CSP no deja fetch a data:). */
describe('captura-cedula-dialog · aArchivo', () => {
  it('convierte la foto del canvas en un JPEG idéntico, sin red', async () => {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 40;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#0f5e15'; ctx.fillRect(0, 0, 64, 40);
    const url = c.toDataURL('image/jpeg', 0.92);
    spyOn(window, 'fetch').and.callThrough();
    const f = aArchivo(url, 'frente.jpg');
    expect(window.fetch).not.toHaveBeenCalled();
    expect(f.name).toBe('frente.jpg');
    expect(f.type).toBe('image/jpeg');
    expect(f.size).toBe(atob(url.split(',')[1]).length);
    const bytes = new Uint8Array(await f.arrayBuffer());
    expect(bytes[0]).toBe(0xff);   // marca de inicio de JPEG
    expect(bytes[1]).toBe(0xd8);
  });

  it('una dataURL rota lanza (y la pantalla lo muestra en vez de quedarse quieta)', () => {
    expect(() => aArchivo('no-es-una-foto', 'x.jpg')).toThrow();
  });
});
