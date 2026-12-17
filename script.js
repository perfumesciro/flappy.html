
const API = "https://api.chess.com/pub";
const MAX_PARTIDAS = 500;

const $ = id => document.getElementById(id);

let partidasActuales = [];
let jugadorActual = "";

async function analizar() {
  const usuario = $("usuario").value.trim();

  $("error").style.display = "none";
  $("error").textContent = "";
  $("resultado").style.display = "none";

  if (!usuario) {
    mostrarError("Escribí un usuario de Chess.com.");
    return;
  }

  $("botonAnalizar").disabled = true;
  mostrarCarga("Buscando jugador...", "Consultando el perfil público de Chess.com", 8);

  try {
    jugadorActual = usuario;

    const jugador = await obtenerJugador(usuario);

    mostrarCarga("Perfil encontrado", "Consultando estadísticas del jugador...", 20);

    const estadisticas = await obtenerEstadisticas(usuario);

    mostrarCarga("Buscando partidas", "Revisando el historial de partidas...", 35);

    const partidas = await descargarPartidas(usuario);

    if (!partidas.length) {
      throw new Error("No se encontraron partidas públicas para este jugador.");
    }

    partidasActuales = partidas;
    mostrarCarga("Analizando partidas", `Procesando ${partidas.length} partidas...`, 80);

    const analisis = construirAnalisis(partidas, usuario);

    mostrarResultados(jugador, estadisticas, analisis, usuario);

    mostrarCarga("Análisis terminado", "Resultados cargados.", 100);
    setTimeout(ocultarCarga, 350);

  } catch (error) {
    console.error(error);
    ocultarCarga();
    mostrarError(error.message || "Ocurrió un error al analizar el jugador.");
  } finally {
    $("botonAnalizar").disabled = false;
  }
}

/* PERFIL */

async function obtenerJugador(usuario) {
  const respuesta = await fetch(`${API}/player/${encodeURIComponent(usuario)}`);

  if (respuesta.status === 404) {
    throw new Error("No existe un jugador con ese usuario en Chess.com.");
  }

  if (!respuesta.ok) {
    throw new Error("Chess.com no pudo devolver el perfil. Probá nuevamente más tarde.");
  }

  return await respuesta.json();
}

/* ESTADÍSTICAS */

async function obtenerEstadisticas(usuario) {
  const respuesta = await fetch(`${API}/player/${encodeURIComponent(usuario)}/stats`);

  if (!respuesta.ok) return null;

  return await respuesta.json();
}

/* HISTORIAL DE PARTIDAS */

async function descargarPartidas(usuario) {
  const respuesta = await fetch(
    `${API}/player/${encodeURIComponent(usuario)}/games/archives`
  );

  if (!respuesta.ok) {
    throw new Error("No se pudo acceder al historial de partidas de Chess.com.");
  }

  const datos = await respuesta.json();
  const archivos = datos.archives || [];

  if (!archivos.length) return [];

  const resultado = [];

  for (let i = archivos.length - 1; i >= 0; i--) {
    if (resultado.length >= MAX_PARTIDAS) break;

    mostrarCarga(
      "Descargando partidas",
      `Revisando archivo ${archivos.length - i} de ${archivos.length}...`,
      Math.min(35 + Math.round(((archivos.length - i) / archivos.length) * 40), 75)
    );

    const archivo = await fetch(archivos[i]);

    if (archivo.status === 429) {
      throw new Error("Chess.com está limitando temporalmente las consultas. Esperá un momento y probá de nuevo.");
    }

    if (!archivo.ok) continue;

    const contenido = await archivo.json();

    for (const partida of (contenido.games || [])) {
      if (esPartidaValida(partida)) resultado.push(partida);
    }

    await pausa(120);
  }

  resultado.sort((a, b) => (b.end_time || 0) - (a.end_time || 0));

  return resultado.slice(0, MAX_PARTIDAS);
}

function esPartidaValida(partida) {
  return partida &&
    partida.pgn &&
    partida.white &&
    partida.black &&
    partida.time_class !== "daily" &&
    partida.rules === "chess";
}

function pausa(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/* ANÁLISIS GENERAL */

function construirAnalisis(partidas, usuario) {
  const analisis = {
    total: partidas.length,
    victorias: 0,
    tablas: 0,
    derrotas: 0,
    desconocidas: 0,
    aperturas: new Map()
  };

  for (const partida of partidas) {
    const resultado = obtenerResultado(partida, usuario);

    if (resultado === "win") analisis.victorias++;
    else if (resultado === "draw") analisis.tablas++;
    else if (resultado === "loss") analisis.derrotas++;
    else analisis.desconocidas++;

    const apertura = obtenerApertura(partida);
    const claveApertura = apertura.nombre;

    if (!analisis.aperturas.has(claveApertura)) {
      analisis.aperturas.set(claveApertura, {
        nombre: claveApertura,
        eco: apertura.eco,
        partidas: 0,
        victorias: 0,
        tablas: 0,
        derrotas: 0,
        variantes: new Map()
      });
    }

    const grupo = analisis.aperturas.get(claveApertura);
    grupo.partidas++;

    if (resultado === "win") grupo.victorias++;
    if (resultado === "draw") grupo.tablas++;
    if (resultado === "loss") grupo.derrotas++;

    const movimientos = obtenerLinea(partida.pgn);
    const claveVariante = movimientos || "Secuencia no disponible";

    if (!grupo.variantes.has(claveVariante)) {
      grupo.variantes.set(claveVariante, {
        linea: claveVariante,
        partidas: 0,
        victorias: 0,
        tablas: 0,
        derrotas: 0,
        juegos: []
      });
    }

    const variante = grupo.variantes.get(claveVariante);
    variante.partidas++;
    variante.juegos.push(partida);

    if (resultado === "win") variante.victorias++;
    if (resultado === "draw") variante.tablas++;
    if (resultado === "loss") variante.derrotas++;
  }

  return analisis;
}

/* RESULTADO DE CADA PARTIDA */

function obtenerResultado(partida, usuario) {
  const nombre = usuario.toLowerCase();
  const blanco = (partida.white.username || "").toLowerCase();
  const negro = (partida.black.username || "").toLowerCase();

  const soyBlancas = blanco === nombre;
  const soyNegras = negro === nombre;

  if (!soyBlancas && !soyNegras) return "unknown";

  const resultadoPGN = obtenerHeader(partida.pgn, "Result");

  if (resultadoPGN === "1-0") {
    return soyBlancas ? "win" : "loss";
  }

  if (resultadoPGN === "0-1") {
    return soyNegras ? "win" : "loss";
  }

  if (resultadoPGN === "1/2-1/2") return "draw";

  const miResultado = soyBlancas
    ? partida.white.result
    : partida.black.result;

  const rivalResultado = soyBlancas
    ? partida.black.result
    : partida.white.result;

  if (miResultado === "win") return "win";
  if (rivalResultado === "win") return "loss";

  const tablas = [
    "agreed",
    "repetition",
    "stalemate",
    "insufficient",
    "50move",
    "timevsinsufficient"
  ];

  if (tablas.includes(miResultado) || tablas.includes(rivalResultado)) {
    return "draw";
  }

  return "unknown";
}

/* APERTURAS */

function obtenerApertura(partida) {
  const nombrePGN = obtenerHeader(partida.pgn, "Opening");
  const ecoPGN = obtenerHeader(partida.pgn, "ECO");

  let nombre = nombrePGN;

  if (!nombre && partida.eco) {
    try {
      const url = new URL(partida.eco);
      const partes = url.pathname.split("/").filter(Boolean);
      nombre = partes[partes.length - 1] || "";
      nombre = nombre.replace(/-/g, " ");
      nombre = nombre.replace(/\b\w/g, letra => letra.toUpperCase());
    } catch {
      nombre = "";
    }
  }

  if (!nombre) nombre = "Apertura no identificada";

  return {
    nombre,
    eco: ecoPGN || obtenerECO(partida.eco)
  };
}

function obtenerECO(url) {
  if (!url) return "";
  try {
    const partes = new URL(url).pathname.split("/").filter(Boolean);
    return partes.find(p => /^[A-E]\d{2}$/i.test(p)) || "";
  } catch {
    return "";
  }
}

/* MOVIMIENTOS */

function obtenerLinea(pgn) {
  if (!pgn) return "";

  const partes = pgn.split(/\r?\n\r?\n/);
  const textoMovimientos = partes.slice(1).join(" ");

  return textoMovimientos
    .replace(/\{[^}]*\}/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\$\d+/g, " ")
    .replace(/\d+\.(\.\.)?/g, " ")
    .replace(/1-0|0-1|1\/2-1\/2|\*/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .slice(0, 12)
    .join(" ") || "Secuencia no disponible";
}

/* HEADERS PGN */

function obtenerHeader(pgn, nombre) {
  if (!pgn) return "";

  const expresion = new RegExp(
    `\\[${nombre}\\s+"([^"]*)"\\]`,
    "i"
  );

  const coincidencia = pgn.match(expresion);
  return coincidencia ? coincidencia[1] : "";
}

/* MOSTRAR RESULTADOS */

function mostrarResultados(jugador, estadisticas, analisis, usuario) {
  $("nombreJugador").textContent =
    jugador.name || jugador.username || usuario;

  const datos = [];

  if (jugador.title) datos.push(`Título: ${jugador.title}`);
  if (jugador.country) datos.push(`País: ${obtenerPais(jugador.country)}`);
  if (jugador.followers !== undefined) {
    datos.push(`Seguidores: ${Number(jugador.followers).toLocaleString("es-AR")}`);
  }

  $("datosJugador").textContent = datos.join(" · ") || "Perfil público de Chess.com";

  $("ratingJugador").textContent = obtenerRating(estadisticas);

  $("total").textContent = analisis.total;
  $("victorias").textContent = analisis.victorias;
  $("tablas").textContent = analisis.tablas;
  $("derrotas").textContent = analisis.derrotas;

  const partidasConResultado =
    analisis.victorias + analisis.tablas + analisis.derrotas;

  const score = partidasConResultado
    ? ((analisis.victorias + analisis.tablas * 0.5) / partidasConResultado) * 100
    : 0;

  $("porcentaje").textContent = `${score.toFixed(1)}%`;

  const textoCalidad = partidasConResultado === analisis.total
    ? `Se analizaron ${analisis.total} partidas. Todas tienen un resultado identificable.`
    : `Se analizaron ${analisis.total} partidas. ${partidasConResultado} tienen un resultado identificable y ${analisis.desconocidas} no pudieron clasificarse. El porcentaje de score se calcula solo con las partidas identificadas.`;

  $("calidadDatos").textContent = textoCalidad;

  mostrarAperturas(analisis);

  $("resultado").style.display = "block";
  $("resultado").scrollIntoView({ behavior: "smooth", block: "start" });
}

function obtenerPais(codigo) {
  if (!codigo) return "";
  const pais = String(codigo).split("/").pop();
  return pais.toUpperCase();
}

function obtenerRating(estadisticas) {
  if (!estadisticas) return "Rating: no disponible";

  const modalidades = [
    ["rapid", "Rapid"],
    ["blitz", "Blitz"],
    ["bullet", "Bullet"],
    ["daily", "Daily"]
  ];

  const disponibles = [];

  for (const [clave, nombre] of modalidades) {
    const rating = estadisticas[clave]?.last?.rating;
    if (rating) disponibles.push(`${nombre}: ${rating}`);
  }

  return disponibles.length
    ? `Ratings · ${disponibles.join(" · ")}`
    : "Rating: no disponible";
}

/* APERTURAS EN PANTALLA */

function mostrarAperturas(analisis) {
  const contenedor = $("aperturas");
  contenedor.innerHTML = "";

  const aperturas = [...analisis.aperturas.values()]
    .sort((a, b) => b.partidas - a.partidas);

  if (!aperturas.length) {
    contenedor.textContent = "No se encontraron aperturas.";
    return;
  }

  for (const apertura of aperturas) {
    contenedor.appendChild(crearApertura(apertura, analisis.total));
  }
}

function crearApertura(apertura, totalGeneral) {
  const elemento = document.createElement("div");
  elemento.className = "opening";

  const porcentaje = totalGeneral
    ? (apertura.partidas / totalGeneral) * 100
    : 0;

  const cabecera = document.createElement("div");
  cabecera.className = "opening-title";

  const nombre = document.createElement("span");
  nombre.className = "opening-name";
  nombre.textContent = apertura.eco
    ? `${apertura.nombre} · ${apertura.eco}`
    : apertura.nombre;

  const cantidad = document.createElement("span");
  cantidad.className = "opening-count";
  cantidad.textContent = `${apertura.partidas} partidas`;

  cabecera.append(nombre, cantidad);

  cabecera.addEventListener("click", () => {
    elemento.classList.toggle("open");
  });

  const barra = document.createElement("div");
  barra.className = "bar";

  const relleno = document.createElement("div");
  relleno.style.width = `${porcentaje}%`;
  barra.appendChild(relleno);

  const datos = document.createElement("div");
  datos.className = "opening-data";
  datos.textContent =
    `Victorias: ${apertura.victorias} · Tablas: ${apertura.tablas} · Derrotas: ${apertura.derrotas}`;

  const contenido = document.createElement("div");
  contenido.className = "opening-content";

  const variantes = [...apertura.variantes.values()]
    .sort((a, b) => b.partidas - a.partidas);

  for (const variante of variantes) {
    contenido.appendChild(crearVariante(variante));
  }

  elemento.append(cabecera, barra, datos, contenido);

  return elemento;
}

/* VARIANTES */

function crearVariante(variante) {
  const elemento = document.createElement("div");
  elemento.className = "variant";

  const arriba = document.createElement("div");
  arriba.className = "variant-top";

  const titulo = document.createElement("span");
  titulo.textContent = `Variante · ${variante.partidas} partidas`;

  const porcentaje = document.createElement("span");
  porcentaje.textContent = `${calcularPorcentaje(variante).toFixed(1)}% score`;

  arriba.append(titulo, porcentaje);

  const movimientos = document.createElement("div");
  movimientos.className = "moves";
  movimientos.textContent = variante.linea;

  const datos = document.createElement("div");
  datos.className = "variant-data";
  datos.textContent =
    `Victorias: ${variante.victorias} · Tablas: ${variante.tablas} · Derrotas: ${variante.derrotas}`;

  const boton = document.createElement("button");
  boton.className = "show-games";
  boton.type = "button";
  boton.textContent = "Ver partidas";

  const lista = document.createElement("div");
  lista.className = "opening-games";

  boton.addEventListener("click", () => {
    const visible = lista.style.display === "block";
    lista.style.display = visible ? "none" : "block";
    boton.textContent = visible ? "Ver partidas" : "Ocultar partidas";
  });

  const juegos = [...variante.juegos]
    .sort((a, b) => (b.end_time || 0) - (a.end_time || 0));

  for (const partida of juegos) {
    lista.appendChild(crearPartida(partida));
  }

  elemento.append(arriba, movimientos, datos, boton, lista);

  return elemento;
}

function calcularPorcentaje(variante) {
  const total =
    variante.victorias + variante.tablas + variante.derrotas;

  if (!total) return 0;

  return (
    (variante.victorias + variante.tablas * 0.5) /
    total
  ) * 100;
}

/* PARTIDAS INDIVIDUALES */

function crearPartida(partida) {
  const elemento = document.createElement("div");
  elemento.className = "game";

  const rival = obtenerRival(partida, jugadorActual);
  const resultado = obtenerResultado(partida, jugadorActual);
  const fecha = partida.end_time
    ? new Date(partida.end_time * 1000).toLocaleDateString("es-AR")
    : "Fecha no disponible";

  const miColor = (partida.white.username || "").toLowerCase() ===
    jugadorActual.toLowerCase()
    ? "Blancas"
    : "Negras";

  const resultadoTexto = {
    win: "Victoria",
    draw: "Tablas",
    loss: "Derrota",
    unknown: "Resultado no disponible"
  }[resultado];

  const izquierda = document.createElement("div");

  const nombre = document.createElement("strong");
  nombre.textContent = `vs ${rival}`;

  const detalle = document.createElement("div");
  detalle.className = "game-data";
  detalle.textContent = `${fecha} · ${miColor} · ${resultadoTexto}`;

  izquierda.append(nombre, detalle);

  const enlace = document.createElement("a");
  enlace.href = partida.url || "#";
  enlace.target = "_blank";
  enlace.rel = "noopener noreferrer";
  enlace.textContent = "Ver partida ↗";

  elemento.append(izquierda, enlace);

  return elemento;
}

function obtenerRival(partida, usuario) {
  const nombre = usuario.toLowerCase();
  const blanco = partida.white.username || "Desconocido";
  const negro = partida.black.username || "Desconocido";

  return blanco.toLowerCase() === nombre ? negro : blanco;
}

/* CARGA Y ERRORES */

function mostrarCarga(titulo, texto, progreso) {
  $("loading").style.display = "block";
  $("loadingTitulo").textContent = titulo;
  $("loadingTexto").textContent = texto;
  $("loadingProgreso").style.width = `${progreso}%`;
}

function ocultarCarga() {
  $("loading").style.display = "none";
}

function mostrarError(mensaje) {
  $("error").textContent = mensaje;
  $("error").style.display = "block";
}

/* BUSCAR CON ENTER */

$("usuario").addEventListener("keydown", event => {
  if (event.key === "Enter") analizar();
});
