import {
  esGradoOtros, esSinEstudios, etiquetaGrado, gradoDaTitulo, gradoEscolaridadFicha, nivelSuperiorDe,
  opcionesDeGrado, preguntaDondeEstudio, preguntaTitulo,
  TITULOS_COLOMBIA, gradoPideTitulo, tituloDeLista, tituloFijoDelGrado, tituloParaGuardar,
} from './grado-escolaridad.util';

describe('grado-escolaridad.util', () => {

  it('los códigos del catálogo salen con el nombre del formulario de la vacante', () => {
    expect(etiquetaGrado('1')).toBe('Primero');
    expect(etiquetaGrado('11')).toBe('Undécimo');
    expect(etiquetaGrado('SIN ESTUDIOS')).toBe('Sin estudio');
    expect(etiquetaGrado('OTROS')).toBe('Otros (estudios después del colegio)');
    // Lo que no es del catálogo conserva su descripción o sale tal cual.
    expect(etiquetaGrado('BACHILLER', 'BACHILLER (respuesta del formulario)')).toBe('BACHILLER (respuesta del formulario)');
    expect(etiquetaGrado('BACHILLER')).toBe('BACHILLER');
  });

  it('ordena con «Sin estudio» de primero y «Otros» de último, y pone el nombre', () => {
    // El orden en que llega el catálogo (por fecha de alta): 1..11, OTROS, SIN ESTUDIOS.
    const llega = [...['1', '2', '10', '11', 'OTROS', 'SIN ESTUDIOS'].map((codigo) => ({ codigo })), { codigo: 'RARO' }];
    const out = opcionesDeGrado(llega);
    expect(out.map((o) => o.codigo)).toEqual(['SIN ESTUDIOS', '1', '2', '10', '11', 'OTROS', 'RARO']);
    expect(out[0]['descripcion']).toBe('Sin estudio');
    expect(out[3]['descripcion']).toBe('Décimo');
    expect(out[6]['descripcion']).toBe('RARO');
    expect(opcionesDeGrado(null)).toEqual([]);
  });

  it('el nivel superior guardado vuelve a una opción de la lista', () => {
    expect(nivelSuperiorDe('TECNÓLOGO')).toBe('TECNOLOGO');
    expect(nivelSuperiorDe('tecnico')).toBe('TECNICO');
    expect(nivelSuperiorDe('NINGUNA,ESPECIALIZACIÓN')).toBe('ESPECIALIZACION');
    expect(nivelSuperiorDe('tecnico: SENA | tecnologo: SENA')).toBe('');
    expect(nivelSuperiorDe(null)).toBe('');
  });

  it('«OTROS» se reconoce con cualquier escritura', () => {
    expect(esGradoOtros('OTROS')).toBeTrue();
    expect(esGradoOtros(' otros ')).toBeTrue();
    expect(esGradoOtros('OTRO')).toBeFalse();
    expect(esGradoOtros('11')).toBeFalse();
  });

  describe('casilla del grado en la ficha técnica y la social', () => {
    it('con OTROS imprime el nivel alcanzado, no «OTROS» (novedad 2026-11-10)', () => {
      expect(gradoEscolaridadFicha({ nivel: 'OTROS', estudios_extra: 'TECNOLOGO' })).toBe('TECNÓLOGO');
      expect(gradoEscolaridadFicha({ nivel: 'OTROS', estudios_extra: 'TÉCNICO' })).toBe('TÉCNICO');
      expect(gradoEscolaridadFicha({ nivel: 'OTROS', estudios_extra: 'CURSO / DIPLOMADO' })).toBe('CURSO / DIPLOMADO');
    });

    it('OTROS sin nivel superior válido sigue diciendo OTROS (no imprime basura)', () => {
      expect(gradoEscolaridadFicha({ nivel: 'OTROS', estudios_extra: '' })).toBe('OTROS');
      expect(gradoEscolaridadFicha({ nivel: 'OTROS', estudios_extra: 'tecnico: X | tecnologo: X' })).toBe('OTROS');
    });

    it('los grados 1..11 y SIN ESTUDIOS salen como están', () => {
      expect(gradoEscolaridadFicha({ nivel: '9', estudios_extra: 'TÉCNICO' })).toBe('9');
      expect(gradoEscolaridadFicha({ nivel: '11' })).toBe('11');
      expect(gradoEscolaridadFicha({ nivel: 'SIN ESTUDIOS' })).toBe('SIN ESTUDIOS');
      expect(gradoEscolaridadFicha(null)).toBe('');
    });
  });
  // Caso 1269724 (2026-11-11): grado 5, no estudia. La barra pedía colegio y año y la
  // Entrevista no los mostraba. Las reglas son las de ms-hr InscripcionCampos (Estudios).
  describe('qué preguntas de estudios se hacen (mismas reglas que la barra)', () => {
    it('ya no estudia con un grado de colegio: colegio y año, sin título', () => {
      expect(preguntaDondeEstudio('5', false)).toBeTrue();
      expect(preguntaTitulo('5', false)).toBeFalse();
      expect(preguntaTitulo('10', false)).toBeFalse();
    });

    it('undécimo u «Otros» también piden el título', () => {
      expect(preguntaTitulo('11', false)).toBeTrue();
      expect(preguntaTitulo('OTROS', false)).toBeTrue();
      expect(preguntaDondeEstudio('OTROS', false)).toBeTrue();
    });

    it('sin estudio o sin grado y sin estudiar hoy: nada', () => {
      expect(preguntaDondeEstudio('SIN ESTUDIOS', false)).toBeFalse();
      expect(preguntaTitulo('SIN ESTUDIOS', false)).toBeFalse();
      expect(preguntaDondeEstudio('', false)).toBeFalse();
      expect(preguntaDondeEstudio(null, null)).toBeFalse();
    });

    it('quien estudia hoy responde las tres, sea cual sea el grado', () => {
      for (const g of ['SIN ESTUDIOS', '3', '11', 'OTROS', '']) {
        expect(preguntaDondeEstudio(g, true)).withContext(g).toBeTrue();
        expect(preguntaTitulo(g, true)).withContext(g).toBeTrue();
      }
    });

    it('grafías viejas del grado', () => {
      expect(esSinEstudios('ninguno')).toBeTrue();
      expect(esSinEstudios('Sin estudio')).toBeTrue();
      expect(gradoDaTitulo('PRIMARIA')).toBeFalse();
      expect(gradoDaTitulo('BACHILLER')).toBeTrue();
      expect(gradoDaTitulo('')).toBeFalse();
    });
  });

  // 2026-11-28: el título sale del grado (copia de la regla del formulario de la vacante).
  describe('título obtenido por grado', () => {
    it('último título obtenido: 1-5 Transición, 6-11 Primaria; Otros, Sin estudio y lo demás no imponen nada', () => {
      for (const g of ['1', '2', '3', '4', '5']) expect(tituloFijoDelGrado(g)?.valor).withContext(g).toBe('TRANSICION');
      for (const g of ['6', '7', '8', '9', '10', '11']) expect(tituloFijoDelGrado(g)?.valor).withContext(g).toBe('PRIMARIA');
      for (const g of ['OTROS', 'SIN ESTUDIOS', '', null, '0', '12']) expect(tituloFijoDelGrado(g)).withContext(String(g)).toBeNull();
    });

    it('se pregunta con un grado de colegio o con Otros; con Sin estudio, no', () => {
      expect(gradoPideTitulo('3')).toBeTrue();
      expect(gradoPideTitulo('OTROS')).toBeTrue();
      expect(gradoPideTitulo('SIN ESTUDIOS')).toBeFalse();
      expect(gradoPideTitulo('')).toBeFalse();
    });

    it('la lista va sin tildes y casa lo que guardó el formulario público con tildes', () => {
      expect(TITULOS_COLOMBIA.every((t) => t.valor === t.valor.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))).toBeTrue();
      expect(tituloDeLista('TECNÓLOGO')).toBe('TECNOLOGO');
      expect(tituloDeLista('Bachiller técnico')).toBe('BACHILLER TECNICO');
      expect(tituloDeLista('TÉCNICO EN SISTEMAS')).toBe('');
      expect(TITULOS_COLOMBIA[0].valor).withContext('Bachiller encabeza la lista de Otros').toBe('BACHILLER');
      expect(tituloDeLista('BACHILLER ACADÉMICO')).withContext('opción de la primera versión').toBe('BACHILLER');
      expect(tituloDeLista('PRIMARIA')).toBe('');
    });

    it('lo que se guarda: el del grado si ya no estudia; si estudia, lo que escribió', () => {
      expect(tituloParaGuardar('4', false, 'BACHILLER ACADEMICO')).toBe('TRANSICION');
      expect(tituloParaGuardar('11', null, '')).toBe('PRIMARIA');
      expect(tituloParaGuardar('8', true, 'NOVENO GRADO')).toBe('NOVENO GRADO');
      expect(tituloParaGuardar('OTROS', false, 'TECNOLOGO')).toBe('TECNOLOGO');
    });
  });
});
