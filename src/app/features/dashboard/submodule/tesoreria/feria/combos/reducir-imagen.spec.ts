import { ErrorVisible } from '../../autorizaciones/utiles/errores';
import {
  CALIDAD_IMAGEN, HerramientasImagen, LADO_MAXIMO, MENSAJE_IMAGEN_ILEGIBLE, MENSAJE_IMAGEN_MUY_PESADA, MENSAJE_IMAGEN_SIN_ACHICAR,
  PESO_MAXIMO_ARCHIVO, medidasReducidas, nombreReducido, reducirImagen, revisarArchivo,
} from './reducir-imagen';

/**
 * En node no hay canvas ni decodificador de imágenes: se prueban las cuentas y las decisiones con unas herramientas
 * de mentira (qué tamaño se dibuja, qué formato se elige, qué se le dice a la persona).
 */
describe('reducirImagen (la foto del combo se achica en el equipo antes de subirla)', () => {

  /** Blob de `n` bytes con el tipo dado. */
  const bytes = (n: number, tipo: string) => new Blob([new Uint8Array(n)], { type: tipo });

  /** Herramientas de mentira: «decodifican» una imagen de `ancho`×`alto` y exportan lo que se les diga por formato. */
  function herramientas(opciones: {
    ancho?: number; alto?: number; falla?: boolean;
    jpeg?: Blob | null; webp?: Blob | null;
  } = {}) {
    const cerrar = jasmine.createSpy('cerrar');
    const exportados: { tipo: string; calidad: number }[] = [];
    const dibujar = jasmine.createSpy('dibujar').and.callFake(() => async (tipo: string, calidad: number) => {
      exportados.push({ tipo, calidad });
      if (tipo === 'image/webp') return opciones.webp === undefined ? bytes(900, 'image/png') : opciones.webp;
      return opciones.jpeg === undefined ? bytes(1000, 'image/jpeg') : opciones.jpeg;
    });
    const decodificar = jasmine.createSpy('decodificar').and.callFake(async () => {
      if (opciones.falla) throw new Error('HEIC: el navegador no la entiende');
      return { ancho: opciones.ancho ?? 4000, alto: opciones.alto ?? 3000, fuente: {}, cerrar };
    });
    return { h: { decodificar, dibujar } as unknown as HerramientasImagen, decodificar, dibujar, cerrar, exportados };
  }

  const foto = (n = 3_000_000, nombre = 'IMG_2041.JPG', tipo = 'image/jpeg') => new File([new Uint8Array(n)], nombre, { type: tipo });

  it('medidas: máximo 800 px por el lado más largo, sin deformar y sin agrandar nunca', () => {
    expect(LADO_MAXIMO).toBe(800);
    expect(medidasReducidas(4000, 3000)).toEqual({ ancho: 800, alto: 600 });
    expect(medidasReducidas(3000, 4000)).toEqual({ ancho: 600, alto: 800 });
    expect(medidasReducidas(1080, 1080)).toEqual({ ancho: 800, alto: 800 });
    expect(medidasReducidas(640, 480)).toEqual({ ancho: 640, alto: 480 });     // ya cabe: igual
    expect(medidasReducidas(10000, 10)).toEqual({ ancho: 800, alto: 1 });      // nunca 0
  });

  it('nombre: el original sin carpetas ni caracteres raros, con la extensión del formato final', () => {
    expect(nombreReducido('IMG_2041.HEIC', 'image/jpeg')).toBe('IMG_2041.jpg');
    expect(nombreReducido('C:\\fotos\\Combo Útiles (2).png', 'image/webp')).toBe('Combo-Utiles-2.webp');
    expect(nombreReducido('', 'image/jpeg')).toBe('imagen.jpg');
    expect(nombreReducido(null, 'image/jpeg')).toBe('imagen.jpg');
    expect(nombreReducido('x'.repeat(200) + '.jpg', 'image/jpeg').length).toBe(64);
  });

  it('más de 15 MB se rechaza ANTES de leerla (el teléfono se quedaría sin memoria)', async () => {
    const t = herramientas();
    const enorme = { size: PESO_MAXIMO_ARCHIVO + 1, type: 'image/jpeg' } as Blob;
    expect(() => revisarArchivo(enorme)).toThrowError(MENSAJE_IMAGEN_MUY_PESADA);
    await expectAsync(reducirImagen(enorme, t.h)).toBeRejectedWithError(ErrorVisible, MENSAJE_IMAGEN_MUY_PESADA);
    expect(t.decodificar).not.toHaveBeenCalled();
  });

  it('un archivo que no es imagen (o vacío) se rechaza con el texto sencillo, sin intentar leerlo', async () => {
    const t = herramientas();
    await expectAsync(reducirImagen(bytes(500, 'application/pdf'), t.h)).toBeRejectedWithError(ErrorVisible, MENSAJE_IMAGEN_ILEGIBLE);
    await expectAsync(reducirImagen(bytes(0, 'image/jpeg'), t.h)).toBeRejectedWithError(ErrorVisible, MENSAJE_IMAGEN_ILEGIBLE);
    expect(t.decodificar).not.toHaveBeenCalled();
    // Sin tipo (algunos teléfonos no lo dicen) sí se intenta.
    expect(() => revisarArchivo(bytes(500, ''))).not.toThrow();
  });

  it('una foto que el navegador no entiende (HEIC en Chrome): «No se pudo leer la imagen. Usa una foto JPG o PNG.»', async () => {
    const t = herramientas({ falla: true });
    await expectAsync(reducirImagen(foto(2_000_000, 'IMG_0001.HEIC', 'image/heic'), t.h))
      .toBeRejectedWithError(ErrorVisible, 'No se pudo leer la imagen. Usa una foto JPG o PNG.');
    expect(t.dibujar).not.toHaveBeenCalled();
  });

  it('dibuja a 800 px y sube JPEG de calidad ~0,82 cuando el WEBP no sale (el navegador devuelve PNG) ; suelta la memoria', async () => {
    const t = herramientas({ ancho: 4032, alto: 3024 });
    const r = await reducirImagen(foto(), t.h);
    expect(t.dibujar).toHaveBeenCalledWith(jasmine.anything(), 800, 600);
    expect(r.tipo).toBe('image/jpeg');
    expect(r.blob.type).toBe('image/jpeg');
    expect(r.nombre).toBe('IMG_2041.jpg');
    expect(r.ancho).toBe(800);
    expect(r.alto).toBe(600);
    expect(t.exportados).toContain({ tipo: 'image/jpeg', calidad: CALIDAD_IMAGEN });
    expect(CALIDAD_IMAGEN).toBeCloseTo(0.82, 2);
    expect(t.cerrar).toHaveBeenCalled();
  });

  it('WEBP si el navegador lo hace de verdad y pesa menos; si pesa más, JPEG', async () => {
    const liviano = await reducirImagen(foto(), herramientas({ webp: bytes(600, 'image/webp'), jpeg: bytes(1000, 'image/jpeg') }).h);
    expect(liviano.tipo).toBe('image/webp');
    expect(liviano.nombre).toBe('IMG_2041.webp');

    const pesado = await reducirImagen(foto(), herramientas({ webp: bytes(1500, 'image/webp'), jpeg: bytes(1000, 'image/jpeg') }).h);
    expect(pesado.tipo).toBe('image/jpeg');
  });

  it('si aun achicada pasa de 2 MB se intenta una vez con menos calidad; si no se logra, lo dice', async () => {
    const t = herramientas({ jpeg: bytes(2 * 1024 * 1024 + 1, 'image/jpeg'), webp: null });
    await expectAsync(reducirImagen(foto(), t.h)).toBeRejectedWithError(ErrorVisible, MENSAJE_IMAGEN_SIN_ACHICAR);
    expect(t.exportados.filter(e => e.tipo === 'image/jpeg').map(e => e.calidad)).toEqual([CALIDAD_IMAGEN, 0.6]);
    expect(t.cerrar).toHaveBeenCalled();
  });

  it('si el navegador no puede exportar nada, lo dice (y no sube nada)', async () => {
    const t = herramientas({ jpeg: null, webp: null });
    await expectAsync(reducirImagen(foto(), t.h)).toBeRejectedWithError(ErrorVisible, MENSAJE_IMAGEN_SIN_ACHICAR);
  });
});
