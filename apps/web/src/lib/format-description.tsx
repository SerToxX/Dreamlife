// Convierte una descripción escrita a mano (con líneas que empiezan con
// "-", "*" o "•" para viñetas) en párrafos + listas reales, en vez de
// mostrar los guiones tal cual como texto plano. Ej:
//   "Taza de cerámica premium.\n- Apta para microondas\n- 350ml"
// se separa en un párrafo intro + una lista con 2 ítems.
export function renderDescription(texto: string) {
  const lineas = texto.split('\n');
  const bloques: { tipo: 'p' | 'ul'; contenido: string[] }[] = [];
  let parrafoActual: string[] = [];
  let listaActual: string[] = [];

  const cerrarParrafo = () => {
    if (parrafoActual.length) { bloques.push({ tipo: 'p', contenido: parrafoActual }); parrafoActual = []; }
  };
  const cerrarLista = () => {
    if (listaActual.length) { bloques.push({ tipo: 'ul', contenido: listaActual }); listaActual = []; }
  };

  for (const lineaCruda of lineas) {
    const linea = lineaCruda.trim();
    const bullet = /^[-*•]\s+(.*)/.exec(linea);
    if (bullet) {
      cerrarParrafo();
      listaActual.push(bullet[1]);
    } else if (linea === '') {
      cerrarParrafo();
      cerrarLista();
    } else {
      cerrarLista();
      parrafoActual.push(linea);
    }
  }
  cerrarParrafo();
  cerrarLista();

  return bloques.map((bloque, i) =>
    bloque.tipo === 'ul' ? (
      <ul key={i} className="list-disc pl-5 space-y-1 mb-3 last:mb-0">
        {bloque.contenido.map((item, j) => <li key={j}>{item}</li>)}
      </ul>
    ) : (
      <p key={i} className="mb-3 last:mb-0 whitespace-pre-line">
        {bloque.contenido.join('\n')}
      </p>
    ),
  );
}
