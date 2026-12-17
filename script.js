
const MAX_PARTIDAS = 500;
const API = "https://api.chess.com/pub/player/";

const $ = id => document.getElementById(id);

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

        const partidas = await descargarPartidas(usuario);

        if (!partidas.length) {
            throw new Error("No encontramos partidas públicas de este jugador.");
        }

        mostrarCarga("🧠 Analizando partidas...", `${partidas.length} partidas descargadas.`, 65);

        const datos = analizarPartidas(partidas, jugador.username);

        mostrarCarga("📊 Preparando resultados...", "Organizando aperturas y variantes.", 90);

        mostrarResultados(datos, jugador);

        mostrarCarga("✅ Análisis terminado", `${datos.total} partidas analizadas.`, 100);

    } catch (e) {
        console.error(e);
        $("error").textContent =
            e.message || "No se pudo completar el análisis.";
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

/* PARTIDAS */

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

/* ANÁLISIS */

function analizarPartidas(partidas, usuario) {
    let victorias = 0;
    let derrotas = 0;
    let tablas = 0;

    const aperturas = {};
    const variantes = [];
    const partidasAnalizadas = [];

    for (const juego of partidas) {
        const pgn = juego.pgn;

        const blancas = header(pgn, "White");
        const negras = header(pgn, "Black");
        const resultado = header(pgn, "Result");

        const esBlancas = blancas.toLowerCase() === usuario.toLowerCase();
        const esNegras = negras.toLowerCase() === usuario.toLowerCase();

        if (!esBlancas && !esNegras) continue;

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
            (header(pgn, "ECO") ? "ECO " + header(pgn, "ECO") : "Apertura no identificada");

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
        grupo[resultadoJugador === "victoria" ? "victorias" :
              resultadoJugador === "derrota" ? "derrotas" : "tablas"]++;

        const fecha = header(pgn, "Date");
        const site = header(pgn, "Site");

        const partida = {
            blancas,
            negras,
            rival: esBlancas ? negras : blancas,
            fecha,
            site,
            resultado,
            resultadoJugador,
            apertura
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
            variante[resultadoJugador === "victoria" ? "victorias" :
                     resultadoJugador === "derrota" ? "derrotas" : "tablas"]++;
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
        score: total ? Math.round((victorias + tablas / 2) / total * 100) : 0,
        aperturas: Object.values(aperturas).sort((a, b) => b.partidas - a.partidas),
        variantes: variantes.sort((a, b) => a.partidas - b.partidas),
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

            lista.style.display = lista.style.display === "none" ? "block" : "none";
            boton.textContent = lista.style.display === "none" ?
                "Mostrar partidas" : "Ocultar partidas";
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
    const blancas = data.partidas.filter(p =>
        p.blancas.toLowerCase() === data.usuario.toLowerCase()
    ).length;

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

/* PARTIDAS */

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

    partidas.forEach(p => contenedor.appendChild(crearPartida(p)));
}

function crearPartida(p) {
    const elemento = document.createElement("div");
    elemento.className = "game";

    const resultado =
        p.resultadoJugador === "victoria" ? "🟢 Victoria" :
        p.resultadoJugador === "derrota" ? "🔴 Derrota" : "🟡 Tablas";

    elemento.innerHTML = `
        <strong>${escapar(p.blancas)} vs ${escapar(p.negras)}</strong>
        <div class="game-data">
            ${resultado} · ${escapar(p.fecha || "Fecha desconocida")}
        </div>
        ${p.site && /^https:\/\/(www\.)?chess\.com\//i.test(p.site) ?
            `<a href="${escapar(p.site)}" target="_blank" rel="noopener noreferrer">Ver partida en Chess.com →</a>` : ""}
    `;

    return elemento;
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
    return d.partidas ?
        Math.round((d.victorias + d.tablas / 2) / d.partidas * 100) : 0;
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
