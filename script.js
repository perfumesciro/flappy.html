
const MAX_PARTIDAS = 500;
const API = "https://api.chess.com/pub/player/";

const $ = id => document.getElementById(id);

let motorAjedrez = null;
let partidaActual = null;
let movimientosActuales = [];
let indiceMovimiento = 0;

/* INICIO */

async function analizar() {
    const usuario = $("usuario").value.trim();

    $("error").textContent = "";
    $("resultado").style.display = "none";

    if (!usuario) {
        $("error").textContent = "Escribí un usuario de Chess.com.";
        return;
    }

    $("botonAnalizar").disabled = true;
    $("botonAnalizar").textContent = "ANALIZANDO...";

    try {
        mostrarCarga("♟ Buscando jugador...", "Consultando Chess.com.", 10);

        const jugador = await obtenerJugador(usuario);

        mostrarCarga("📥 Descargando partidas...", "Buscando el historial público.", 25);

        const partidas = await descargarPartidas(jugador.username);

        if (!partidas.length) {
            throw new Error("No encontramos partidas públicas de este jugador.");
        }

        mostrarCarga(
            "🧠 Analizando partidas...",
            `${partidas.length} partidas descargadas.`,
            65
        );

        const datos = analizarPartidas(partidas, jugador.username);

        if (!datos.total) {
            throw new Error("No encontramos partidas válidas para este usuario.");
        }

        mostrarCarga("📊 Preparando resultados...", "Organizando aperturas y variantes.", 90);

        mostrarResultados(datos, jugador);

        mostrarCarga("✅ Análisis terminado", `${datos.total} partidas analizadas.`, 100);

    } catch (e) {
        console.error(e);
        $("error").textContent = e.message || "No se pudo completar el análisis.";
    } finally {
        $("botonAnalizar").disabled = false;
        $("botonAnalizar").textContent = "ANALIZAR";
        setTimeout(ocultarCarga, 500);
    }
}

/* CARGA */

function mostrarCarga(titulo, texto, progreso) {
    $("loading").style.display = "block";
    $("loadingTitulo").textContent = titulo;
    $("loadingTexto").textContent = texto;
    $("loadingProgreso").style.width = progreso + "%";
}

function ocultarCarga() {
    $("loading").style.display = "none";
    $("loadingProgreso").style.width = "0%";
}

/* PERFIL */

async function obtenerJugador(usuario) {
    const respuesta = await fetch(API + encodeURIComponent(usuario));

    if (respuesta.status === 404) {
        throw new Error("El usuario no existe en Chess.com.");
    }

    if (!respuesta.ok) {
        throw new Error("Error al consultar el perfil de Chess.com.");
    }

    const perfil = await respuesta.json();

    let stats = {};

    try {
        const r = await fetch(API + encodeURIComponent(usuario) + "/stats");
        if (r.ok) stats = await r.json();
    } catch (e) {
        console.warn("No se pudieron consultar los ratings.", e);
    }

    return {
        username: perfil.username || usuario,
        title: perfil.title || "",
        url: perfil.url || `https://www.chess.com/member/${encodeURIComponent(usuario)}`,
        avatar: perfil.avatar || "",
        blitz: stats.chess_blitz?.last?.rating ?? null,
        rapid: stats.chess_rapid?.last?.rating ?? null,
        bullet: stats.chess_bullet?.last?.rating ?? null,
        daily: stats.chess_daily?.last?.rating ?? null
    };
}

/* DESCARGA DE PARTIDAS */

async function descargarPartidas(usuario) {
    const url = API + encodeURIComponent(usuario) + "/games/archives";
    const respuesta = await fetch(url);

    if (!respuesta.ok) {
        throw new Error("No se pudo acceder al historial de partidas.");
    }

    const datos = await respuesta.json();
    const archivos = (datos.archives || []).slice().reverse();

    if (!archivos.length) {
        throw new Error("Este jugador no tiene partidas públicas.");
    }

    const partidas = [];

    for (let i = 0; i < archivos.length && partidas.length < MAX_PARTIDAS; i++) {
        const r = await fetch(archivos[i]);

        if (r.status === 429) {
            throw new Error("Chess.com limitó las consultas. Probá más tarde.");
        }

        if (!r.ok) continue;

        const mes = await r.json();

        for (const juego of (mes.games || []).slice().reverse()) {
            if (!juego.pgn) continue;
            if (juego.rules && juego.rules !== "chess") continue;

            partidas.push(juego);

            if (partidas.length >= MAX_PARTIDAS) break;
        }

        mostrarCarga(
            "📥 Descargando partidas...",
            `${partidas.length} partidas encontradas.`,
            Math.min(60, 25 + Math.round((i + 1) / archivos.length * 35))
        );
    }

    return partidas;
}

/* PGN */

function header(pgn, nombre) {
    const regex = new RegExp(
        "^\\[" + nombre + "\\s+\"([^\"]*)\"\\]",
        "mi"
    );

    return pgn.match(regex)?.[1] || "";
}

function obtenerMovimientos(pgn) {
    const partes = pgn.split(/\r?\n\r?\n/);
    let texto = partes.slice(1).join(" ");

    texto = texto.replace(/\{[^}]*\}/g, " ");
    texto = texto.replace(/\([^)]*\)/g, " ");
    texto = texto.replace(/\$\d+/g, " ");
    texto = texto.replace(/\d+\.(\.\.)?/g, " ");
    texto = texto.replace(/1-0|0-1|1\/2-1\/2|\*/g, " ");

    return texto.split(/\s+/).filter(Boolean);
}

/* FECHAS */

function obtenerFecha(juego, pgn) {
    // Chess.com proporciona end_time como timestamp Unix.
    if (juego.end_time) {
        const fecha = new Date(juego.end_time * 1000);

        if (!isNaN(fecha.getTime())) {
            return fecha.toLocaleDateString("es-AR", {
                day: "2-digit",
                month: "2-digit",
                year: "numeric"
            });
        }
    }

    // Alternativa: fecha original del PGN.
    const fechaPGN = header(pgn, "Date");

    if (fechaPGN && /^\d{4}\.\d{2}\.\d{2}$/.test(fechaPGN)) {
        const [anio, mes, dia] = fechaPGN.split(".");
        return `${dia}/${mes}/${anio}`;
    }

    return "Fecha no disponible";
}

/* ANÁLISIS */

function analizarPartidas(partidas, usuario) {
    let victorias = 0;
    let derrotas = 0;
    let tablas = 0;

    const aperturas = {};
    const variantes = [];
    const partidasAnalizadas = [];

    for (const juego of partidas) {
        const pgn = juego.pgn || "";

        // Nombres y ratings originales de Chess.com.
        const blancas = juego.white?.username || header(pgn, "White");
        const negras = juego.black?.username || header(pgn, "Black");

        if (!blancas || !negras) continue;

        const ratingBlancas = juego.white?.rating ?? null;
        const ratingNegras = juego.black?.rating ?? null;

        const esBlancas = blancas.toLowerCase() === usuario.toLowerCase();
        const esNegras = negras.toLowerCase() === usuario.toLowerCase();

        if (!esBlancas && !esNegras) continue;

        const resultado = header(pgn, "Result");

        let resultadoJugador = "desconocido";

        if (resultado === "1/2-1/2") {
            resultadoJugador = "tablas";
        } else if (resultado === "1-0") {
            resultadoJugador = esBlancas ? "victoria" : "derrota";
        } else if (resultado === "0-1") {
            resultadoJugador = esNegras ? "victoria" : "derrota";
        }

        if (resultadoJugador === "desconocido") continue;

        if (resultadoJugador === "victoria") victorias++;
        if (resultadoJugador === "derrota") derrotas++;
        if (resultadoJugador === "tablas") tablas++;

        const apertura =
            header(pgn, "Opening") ||
            (header(pgn, "ECO")
                ? "ECO " + header(pgn, "ECO")
                : "Apertura no identificada");

        if (!aperturas[apertura]) {
            aperturas[apertura] = {
                nombre: apertura,
                partidas: 0,
                victorias: 0,
                derrotas: 0,
                tablas: 0,
                juegos: []
            };
        }

        const grupo = aperturas[apertura];

        grupo.partidas++;

        grupo[
            resultadoJugador === "victoria" ? "victorias" :
            resultadoJugador === "derrota" ? "derrotas" : "tablas"
        ]++;

        const partida = {
            blancas,
            negras,
            ratingBlancas,
            ratingNegras,

            rival: esBlancas ? negras : blancas,

            ratingRival: esBlancas ? ratingNegras : ratingBlancas,
            miRating: esBlancas ? ratingBlancas : ratingNegras,

            color: esBlancas ? "Blancas" : "Negras",

            fecha: obtenerFecha(juego, pgn),

            site: juego.url || header(pgn, "Site"),

            resultado,
            resultadoJugador,
            apertura,
            pgn
        };

        grupo.juegos.push(partida);
        partidasAnalizadas.push(partida);

        const movimientos = obtenerMovimientos(pgn);
        const linea = movimientos.slice(0, 10).join(" ");

        if (linea) {
            let variante = variantes.find(v =>
                v.apertura === apertura && v.linea === linea
            );

            if (!variante) {
                variante = {
                    apertura,
                    linea,
                    partidas: 0,
                    victorias: 0,
                    derrotas: 0,
                    tablas: 0,
                    juegos: []
                };

                variantes.push(variante);
            }

            variante.partidas++;

            variante[
                resultadoJugador === "victoria" ? "victorias" :
                resultadoJugador === "derrota" ? "derrotas" : "tablas"
            ]++;

            variante.juegos.push(partida);
        }
    }

    const total = victorias + derrotas + tablas;

    return {
        usuario,
        total,
        victorias,
        derrotas,
        tablas,

        score: total
            ? Math.round((victorias + tablas / 2) / total * 100)
            : 0,

        aperturas: Object.values(aperturas)
            .sort((a, b) => b.partidas - a.partidas),

        variantes: variantes
            .sort((a, b) => b.partidas - a.partidas),

        partidas: partidasAnalizadas
    };
}

/* RESULTADOS GENERALES */

function mostrarResultados(data, jugador) {
    $("resultado").style.display = "block";

    $("nombreJugador").textContent = jugador.username;

    $("datosJugador").textContent =
        (jugador.title ? jugador.title + " · " : "") + "Chess.com";

    $("ratingJugador").textContent =
        `Blitz: ${formato(jugador.blitz)} · Rapid: ${formato(jugador.rapid)} · Bullet: ${formato(jugador.bullet)}`;

    $("total").textContent = data.total;
    $("victorias").textContent = data.victorias;
    $("derrotas").textContent = data.derrotas;
    $("tablas").textContent = data.tablas;
    $("porcentaje").textContent = data.score + "%";

    mostrarCalidad(data);
    mostrarAperturas(data.aperturas);
    mostrarVariantes(data.variantes);
    mostrarPreparacion(data);
    mostrarPartidas(data.partidas);
    mostrarPerfil(jugador, data);

    $("resultado").scrollIntoView({ behavior: "smooth" });
}

function formato(valor) {
    return valor == null ? "N/D" : valor;
}

/* CALIDAD DE DATOS */

function mostrarCalidad(data) {
    $("calidadDatos").textContent =
        `Se analizaron ${data.total} partidas públicas descargadas de Chess.com. ` +
        `Victorias: ${data.victorias}, derrotas: ${data.derrotas}, tablas: ${data.tablas}. ` +
        `Score: ${data.score}%.`;
}

/* APERTURAS */

function mostrarAperturas(aperturas) {
    const contenedor = $("aperturas");
    contenedor.innerHTML = "";

    if (!aperturas.length) {
        contenedor.textContent = "No hay datos de aperturas.";
        return;
    }

    aperturas.forEach(a => {
        const elemento = document.createElement("div");
        elemento.className = "opening";

        const porcentaje = calcularScore(a);

        const titulo = document.createElement("div");
        titulo.className = "opening-title";

        titulo.innerHTML = `
            <strong>${escapar(a.nombre)}</strong>
            <strong>${porcentaje}%</strong>
        `;

        const info = document.createElement("div");
        info.className = "opening-data";

        info.textContent =
            `${a.partidas} partidas · ${a.victorias} victorias · ${a.tablas} tablas · ${a.derrotas} derrotas`;

        const barra = document.createElement("div");
        barra.className = "bar";
        barra.innerHTML = `<div style="width:${porcentaje}%"></div>`;

        const contenido = document.createElement("div");
        contenido.className = "opening-content";
        contenido.style.display = "none";

        titulo.addEventListener("click", () => {
            contenido.style.display =
                contenido.style.display === "none" ? "block" : "none";

            elemento.classList.toggle("open");
        });

        const boton = document.createElement("button");
        boton.className = "show-games";
        boton.textContent = "Mostrar partidas";

        const lista = document.createElement("div");
        lista.style.display = "none";

        boton.addEventListener("click", () => {
            if (lista.childElementCount === 0) {
                a.juegos.forEach(p => lista.appendChild(crearPartida(p)));
            }

            lista.style.display =
                lista.style.display === "none" ? "block" : "none";

            boton.textContent =
                lista.style.display === "none"
                    ? "Mostrar partidas"
                    : "Ocultar partidas";
        });

        contenido.appendChild(boton);
        contenido.appendChild(lista);

        elemento.append(titulo, barra, info, contenido);
        contenedor.appendChild(elemento);
    });
}

/* VARIANTES */

function mostrarVariantes(variantes) {
    const contenedor = $("variantes");
    contenedor.innerHTML = "";

    if (!variantes.length) {
        contenedor.textContent = "No hay suficientes datos de variantes.";
        return;
    }

    variantes.slice(0, 20).forEach(v => {
        const elemento = document.createElement("div");
        elemento.className = "variant";

        const titulo = document.createElement("div");
        titulo.className = "variant-top";

        titulo.innerHTML = `
            <strong>${escapar(v.apertura)}</strong>
            <strong>${calcularScore(v)}%</strong>
        `;

        const movimientos = document.createElement("div");
        movimientos.className = "moves";
        movimientos.textContent = v.linea;

        const info = document.createElement("div");
        info.className = "variant-data";

        info.textContent =
            `${v.partidas} partidas · ${v.victorias} victorias · ${v.tablas} tablas · ${v.derrotas} derrotas`;

        elemento.append(titulo, movimientos, info);
        contenedor.appendChild(elemento);
    });
}

/* PREPARACIÓN */

function mostrarPreparacion(data) {
    const blancas = data.partidas.filter(p => p.color === "Blancas").length;
    const negras = data.total - blancas;

    const principal = data.aperturas[0];

    $("preparacion").innerHTML = `
        <div class="info">
            <p><strong>Partidas analizadas:</strong> ${data.total}</p>
            <p><strong>Con blancas:</strong> ${blancas}</p>
            <p><strong>Con negras:</strong> ${negras}</p>
            <p><strong>Score:</strong> ${data.score}%</p>
            <p><strong>Apertura más frecuente:</strong>
            ${principal ? escapar(principal.nombre) : "Sin datos"}</p>
            <p>Esta información refleja tendencias estadísticas de las partidas descargadas. No es una evaluación de motor ni una predicción.</p>
        </div>
    `;
}

/* HISTORIAL */

function mostrarPartidas(partidas) {
    const contenedor = $("partidas");
    contenedor.innerHTML = "";

    if (!partidas.length) {
        contenedor.textContent = "No hay partidas disponibles.";
        return;
    }

    const aviso = document.createElement("p");
    aviso.className = "info";
    aviso.textContent = `Se muestran ${partidas.length} partidas.`;

    contenedor.appendChild(aviso);

    partidas.forEach(p => {
        contenedor.appendChild(crearPartida(p));
    });
}

/* TARJETA DE PARTIDA */

function crearPartida(p) {
    const elemento = document.createElement("div");
    elemento.className = "game";

    const resultado =
        p.resultadoJugador === "victoria" ? "🟢 Victoria" :
        p.resultadoJugador === "derrota" ? "🔴 Derrota" : "🟡 Tablas";

    const eloBlancas = formato(p.ratingBlancas);
    const eloNegras = formato(p.ratingNegras);

    elemento.innerHTML = `
        <strong>${escapar(p.blancas)} vs ${escapar(p.negras)}</strong>

        <div class="game-data">
            ♔ Blancas: ${escapar(p.blancas)} · Elo: ${escapar(eloBlancas)}
        </div>

        <div class="game-data">
            ♚ Negras: ${escapar(p.negras)} · Elo: ${escapar(eloNegras)}
        </div>

        <div class="game-data">
            Tu color: ${escapar(p.color)}
        </div>

        <div class="game-data">
            Rival: ${escapar(p.rival)} · Elo: ${escapar(formato(p.ratingRival))}
        </div>

        <div class="game-data">
            ${resultado}
        </div>

        <div class="game-data">
            Fecha: ${escapar(p.fecha)}
        </div>

        <div class="game-data">
            ${escapar(p.apertura)}
        </div>
    `;

    const boton = document.createElement("button");
    boton.className = "show-games";
    boton.textContent = "VER PARTIDA";

    boton.addEventListener("click", () => {
        abrirPartida(p);
    });

    elemento.appendChild(boton);

    if (p.site && /^https:\/\/(www\.)?chess\.com\//i.test(p.site)) {
        const enlace = document.createElement("a");

        enlace.href = p.site;
        enlace.target = "_blank";
        enlace.rel = "noopener noreferrer";
        enlace.textContent = "Ver partida en Chess.com →";

        elemento.appendChild(enlace);
    }

    return elemento;
}

/* MOTOR DE AJEDREZ */

function cargarMotorAjedrez() {
    if (window.Chess) {
        return Promise.resolve(window.Chess);
    }

    if (motorAjedrez) {
        return motorAjedrez;
    }

    motorAjedrez = new Promise((resolve, reject) => {
        const script = document.createElement("script");

        script.src = "https://cdnjs.cloudflare.com/ajax/libs/chess.js/0.10.3/chess.min.js";

        script.onload = () => {
            if (window.Chess) {
                resolve(window.Chess);
            } else {
                reject(new Error("No se pudo iniciar el motor del tablero."));
            }
        };

        script.onerror = () => {
            motorAjedrez = null;
            reject(new Error("No se pudo cargar el visor de ajedrez. Revisá tu conexión."));
        };

        document.head.appendChild(script);
    });

    return motorAjedrez;
}

/* VISOR */

async function abrirPartida(p) {
    try {
        const Chess = await cargarMotorAjedrez();

        if (!p.pgn) {
            throw new Error("Esta partida no tiene datos PGN disponibles.");
        }

        const juego = new Chess();

        const cargada = juego.load_pgn(p.pgn, { sloppy: true });

        if (!cargada) {
            throw new Error("No se pudo interpretar el PGN de esta partida.");
        }

        movimientosActuales = juego.history({ verbose: true });
        indiceMovimiento = 0;

        partidaActual = {
            datos: p,
            movimientos: movimientosActuales
        };

        crearContenedorVisor();
        renderizarVisor();

        $("visorPartida").scrollIntoView({
            behavior: "smooth",
            block: "start"
        });

    } catch (error) {
        console.error(error);
        alert(error.message || "No se pudo abrir esta partida.");
    }
}

function crearContenedorVisor() {
    let visor = $("visorPartida");

    if (visor) return visor;

    visor = document.createElement("div");
    visor.id = "visorPartida";
    visor.className = "chess-viewer";

    $("partidas").prepend(visor);

    return visor;
}

/* ESTILOS DEL VISOR */

function instalarEstilosVisor() {
    if ($("estilosVisorChessScout")) return;

    const estilo = document.createElement("style");
    estilo.id = "estilosVisorChessScout";

    estilo.textContent = `
        .chess-viewer {
            background: #171a18;
            color: #f2f2ed;
            border: 1px solid #343a35;
            border-radius: 14px;
            padding: 16px;
            margin: 18px 0;
            width: 100%;
            box-sizing: border-box;
        }

        .chess-viewer * {
            box-sizing: border-box;
        }

        .chess-viewer-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 10px;
            flex-wrap: wrap;
            margin-bottom: 14px;
        }

        .chess-viewer-header h3 {
            margin: 0;
            font-size: 17px;
        }

        .chess-viewer-close {
            background: #303832;
            color: white;
            border: 0;
            padding: 8px 12px;
            border-radius: 7px;
            cursor: pointer;
        }

        .chess-board {
            width: min(100%, 460px);
            aspect-ratio: 1 / 1;
            display: grid;
            grid-template-columns: repeat(8, 1fr);
            grid-template-rows: repeat(8, 1fr);
            margin: 0 auto 16px;
            border: 3px solid #303832;
            border-radius: 3px;
            overflow: hidden;
        }

        .chess-square {
            display: flex;
            align-items: center;
            justify-content: center;
            position: relative;
            font-family: "Arial Unicode MS", "DejaVu Sans", sans-serif;
            font-size: clamp(22px, 7vw, 48px);
            line-height: 1;
            user-select: none;
        }

        .chess-light {
            background: #eeeed2;
        }

        .chess-dark {
            background: #769656;
        }

        .chess-piece-white {
            color: #fff;
            text-shadow: 1px 2px 2px #333, -1px -1px 1px #333;
        }

        .chess-piece-black {
            color: #202020;
            text-shadow: 0 1px 1px #aaa;
        }

        .chess-square.last-move {
            box-shadow: inset 0 0 0 4px rgba(255, 220, 70, .55);
        }

        .chess-controls {
            display: flex;
            flex-wrap: wrap;
            justify-content: center;
            gap: 8px;
            margin: 12px 0;
        }

        .chess-controls button {
            background: #303832;
            color: white;
            border: 1px solid #4a554b;
            padding: 10px 14px;
            border-radius: 8px;
            cursor: pointer;
            font-size: 14px;
        }

        .chess-controls button:disabled {
            opacity: .35;
            cursor: not-allowed;
        }

        .chess-controls button:not(:disabled):hover {
            background: #465447;
        }

        .chess-move-status {
            text-align: center;
            color: #c7d4c4;
            margin: 10px 0;
            font-size: 14px;
        }

        .chess-move-list {
            display: flex;
            flex-wrap: wrap;
            gap: 5px;
            max-height: 180px;
            overflow-y: auto;
            padding: 10px;
            background: #202521;
            border-radius: 8px;
        }

        .chess-move-list button {
            background: #303832;
            color: #eee;
            border: 1px solid #485148;
            padding: 5px 8px;
            border-radius: 5px;
            cursor: pointer;
        }

        .chess-move-list button.active {
            background: #66864e;
            border-color: #91b875;
        }

        .chess-viewer-note {
            color: #aeb8ae;
            font-size: 12px;
            text-align: center;
            margin-top: 12px;
        }
    `;

    document.head.appendChild(estilo);
}

/* DIBUJAR TABLERO */

function dibujarTablero(juego, ultimoMovimiento) {
    const tablero = $("chessBoard");
    tablero.innerHTML = "";

    const piezas = {
        wk: "♔", wq: "♕", wr: "♖",
        wb: "♗", wn: "♘", wp: "♙",
        bk: "♚", bq: "♛", br: "♜",
        bb: "♝", bn: "♞", bp: "♟"
    };

    const posicion = juego.board();

    for (let fila = 0; fila < 8; fila++) {
        for (let columna = 0; columna < 8; columna++) {
            const pieza = posicion[fila][columna];

            const casilla = document.createElement("div");

            casilla.className =
                "chess-square " +
                ((fila + columna) % 2 === 0 ? "chess-light" : "chess-dark");

            const nombreCasilla = "abcdefgh"[columna] + (8 - fila);

            if (
                ultimoMovimiento &&
                (nombreCasilla === ultimoMovimiento.from ||
                 nombreCasilla === ultimoMovimiento.to)
            ) {
                casilla.classList.add("last-move");
            }

            if (pieza) {
                casilla.textContent = piezas[pieza.color + pieza.type];

                casilla.classList.add(
                    pieza.color === "w"
                        ? "chess-piece-white"
                        : "chess-piece-black"
                );
            }

            tablero.appendChild(casilla);
        }
    }
}

/* LISTA DE MOVIMIENTOS */

function dibujarListaMovimientos() {
    const lista = $("chessMoveList");
    lista.innerHTML = "";

    if (!movimientosActuales.length) {
        lista.textContent = "Esta partida no contiene movimientos.";
        return;
    }

    movimientosActuales.forEach((movimiento, indice) => {
        if (indice % 2 === 0) {
            const numero = document.createElement("span");

            numero.textContent = `${Math.floor(indice / 2) + 1}.`;
            numero.style.color = "#aeb8ae";
            numero.style.padding = "5px 2px";

            lista.appendChild(numero);
        }

        const boton = document.createElement("button");

        boton.textContent = movimiento.san;

        boton.addEventListener("click", () => {
            irMovimiento(indice + 1);
        });

        if (indice < indiceMovimiento) {
            boton.classList.add("active");
        }

        lista.appendChild(boton);
    });
}

/* POSICIÓN DEL TABLERO */

function obtenerPosicion(indice) {
    const Chess = window.Chess;
    const juego = new Chess();

    let ultimoMovimiento = null;

    for (let i = 0; i < indice; i++) {
        ultimoMovimiento = juego.move(movimientosActuales[i].san);

        if (!ultimoMovimiento) {
            throw new Error("No se pudo reproducir uno de los movimientos.");
        }
    }

    return {
        juego,
        ultimoMovimiento
    };
}

/* MOSTRAR VISOR */

function renderizarVisor() {
    instalarEstilosVisor();

    const visor = $("visorPartida");
    const p = partidaActual.datos;

    visor.style.display = "block";

    visor.innerHTML = `
        <div class="chess-viewer-header">
            <h3>♟ VISOR DE PARTIDA</h3>
            <button class="chess-viewer-close" id="cerrarVisor">
                CERRAR
            </button>
        </div>

        <p style="text-align:center;margin:5px 0 14px;">
            <strong>${escapar(p.blancas)} vs ${escapar(p.negras)}</strong>
        </p>

        <div class="chess-board" id="chessBoard"></div>

        <div class="chess-move-status" id="chessMoveStatus"></div>

        <div class="chess-controls">
            <button id="movimientoInicio">|◀</button>
            <button id="movimientoAnterior">◀</button>
            <button id="movimientoSiguiente">▶</button>
            <button id="movimientoFinal">▶|</button>
        </div>

        <div class="chess-move-list" id="chessMoveList"></div>

        <p class="chess-viewer-note">
            Visor de movimientos PGN. No realiza análisis con Stockfish.
        </p>
    `;

    $("cerrarVisor").addEventListener("click", () => {
        visor.style.display = "none";
    });

    $("movimientoInicio").addEventListener("click", () => {
        irMovimiento(0);
    });

    $("movimientoAnterior").addEventListener("click", () => {
        irMovimiento(indiceMovimiento - 1);
    });

    $("movimientoSiguiente").addEventListener("click", () => {
        irMovimiento(indiceMovimiento + 1);
    });

    $("movimientoFinal").addEventListener("click", () => {
        irMovimiento(movimientosActuales.length);
    });

    actualizarTablero();
}

/* CAMBIAR MOVIMIENTO */

function irMovimiento(indice) {
    indiceMovimiento = Math.max(
        0,
        Math.min(indice, movimientosActuales.length)
    );

    actualizarTablero();
}

/* ACTUALIZAR TABLERO */

function actualizarTablero() {
    const posicion = obtenerPosicion(indiceMovimiento);

    dibujarTablero(
        posicion.juego,
        posicion.ultimoMovimiento
    );

    const estado = $("chessMoveStatus");

    if (indiceMovimiento === 0) {
        estado.textContent = "Posición inicial";
    } else {
        const movimiento = movimientosActuales[indiceMovimiento - 1];

        const color = movimiento.color === "w" ? "Blancas" : "Negras";

        estado.textContent =
            `Movimiento ${Math.ceil(indiceMovimiento / 2)} · ${color}: ${movimiento.san}`;
    }

    $("movimientoInicio").disabled = indiceMovimiento === 0;
    $("movimientoAnterior").disabled = indiceMovimiento === 0;

    $("movimientoSiguiente").disabled =
        indiceMovimiento >= movimientosActuales.length;

    $("movimientoFinal").disabled =
        indiceMovimiento >= movimientosActuales.length;

    dibujarListaMovimientos();
}

/* PERFIL */

function mostrarPerfil(jugador, data) {
    const perfil = $("informacionPerfil");

    perfil.innerHTML = `
        <p><strong>Usuario:</strong> ${escapar(jugador.username)}</p>
        <p><strong>Plataforma:</strong> Chess.com</p>
        <p><strong>Partidas analizadas:</strong> ${data.total}</p>
        <p><a href="${escapar(jugador.url)}" target="_blank" rel="noopener noreferrer">Abrir perfil de Chess.com →</a></p>
        <p>Fuente: API pública de Chess.com.</p>
    `;
}

/* UTILIDADES */

function calcularScore(d) {
    return d.partidas
        ? Math.round((d.victorias + d.tablas / 2) / d.partidas * 100)
        : 0;
}

function escapar(texto) {
    return String(texto ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}

/* ENTER */

$("usuario").addEventListener("keydown", event => {
    if (event.key === "Enter") analizar();
});
