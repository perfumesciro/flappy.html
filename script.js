
const MAX_PARTIDAS = 500;
const API = "https://api.chess.com/pub";

const $ = id => document.getElementById(id);

let partidasAnalizadas = [];
let aperturasAnalizadas = [];

function esperar(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function obtenerJSON(url) {
    const respuesta = await fetch(url);

    if (respuesta.status === 404) {
        throw new Error("No se encontró el usuario o la información solicitada.");
    }

    if (respuesta.status === 429) {
        throw new Error("Chess.com está limitando las consultas. Esperá un momento y volvé a intentar.");
    }

    if (!respuesta.ok) {
        throw new Error("No se pudo conectar con Chess.com. Código: " + respuesta.status);
    }

    return await respuesta.json();
}

/* =========================
   ANALIZAR JUGADOR
========================= */

async function analizar() {
    const usuario = $("usuario").value.trim();

    $("error").textContent = "";
    $("resultado").style.display = "none";

    if (!usuario) {
        $("error").textContent = "Escribí un usuario de Chess.com.";
        return;
    }

    const boton = $("botonAnalizar");
    boton.disabled = true;
    boton.textContent = "Analizando...";

    mostrarCarga(true, "Conectando con Chess.com", "Buscando el perfil...");

    try {
        const perfil = await obtenerJSON(
            `${API}/player/${encodeURIComponent(usuario)}`
        );

        let estadisticas = {};

        try {
            estadisticas = await obtenerJSON(
                `${API}/player/${encodeURIComponent(usuario)}/stats`
            );
        } catch (error) {
            console.warn("No se pudieron cargar las estadísticas:", error);
        }

        mostrarCarga(true, "Buscando partidas", "Obteniendo el historial...");

        const archivos = await obtenerJSON(
            `${API}/player/${encodeURIComponent(usuario)}/games/archives`
        );

        if (!archivos.archives || archivos.archives.length === 0) {
            throw new Error("Este jugador todavía no tiene partidas públicas disponibles.");
        }

        let partidas = [];

        const meses = [...archivos.archives].reverse();

        for (let i = 0; i < meses.length; i++) {
            const porcentaje = Math.round((i / meses.length) * 100);

            mostrarCarga(
                true,
                "Descargando partidas",
                `Revisando historial... ${partidas.length} partidas encontradas`,
                porcentaje
            );

            try {
                const archivo = await obtenerJSON(meses[i]);

                if (archivo.games) {
                    const juegos = archivo.games.filter(juego => {
                        return !juego.rules || juego.rules === "chess";
                    });

                    partidas.push(...juegos);
                }
            } catch (error) {
                console.warn("No se pudo cargar un archivo:", meses[i], error);
            }

            if (partidas.length >= MAX_PARTIDAS) {
                break;
            }

            await esperar(80);
        }

        partidas = partidas
            .sort((a, b) => (b.end_time || 0) - (a.end_time || 0))
            .slice(0, MAX_PARTIDAS);

        if (partidas.length === 0) {
            throw new Error("No se encontraron partidas de ajedrez estándar.");
        }

        mostrarCarga(true, "Analizando aperturas", "Procesando movimientos...");

        const analisis = construirAnalisis(partidas, usuario);

        partidasAnalizadas = partidas;
        aperturasAnalizadas = analisis.aperturas;

        mostrarResultados(perfil, estadisticas, analisis, usuario);

        mostrarCarga(false);

        $("resultado").style.display = "block";

    } catch (error) {
        mostrarCarga(false);
        $("error").textContent = error.message || "Ocurrió un error al analizar el jugador.";
        console.error(error);

    } finally {
        boton.disabled = false;
        boton.textContent = "Analizar jugador";
    }
}

/* =========================
   CARGA
========================= */

function mostrarCarga(visible, titulo = "", texto = "", progreso = 0) {
    $("loading").style.display = visible ? "block" : "none";

    if (titulo) $("loadingTitulo").textContent = titulo;
    if (texto) $("loadingTexto").textContent = texto;

    $("loadingProgreso").style.width = progreso + "%";
}

/* =========================
   ENCABEZADOS PGN
========================= */

function obtenerHeader(pgn, nombre) {
    if (!pgn) return "";

    const regex = new RegExp(
        "^\\[" + nombre + "\\s+\"([^\"]*)\"\\]",
        "mi"
    );

    const coincidencia = pgn.match(regex);

    return coincidencia ? coincidencia[1] : "";
}

/* =========================
   OBTENER APERTURA
========================= */

function obtenerApertura(juego) {
    const pgn = juego.pgn || "";

    const codigo = obtenerHeader(pgn, "ECO");
    const url = juego.eco || obtenerHeader(pgn, "ECOUrl");

    let nombre = "";

    if (url) {
        try {
            const partes = url.split("/").filter(Boolean);
            let slug = partes[partes.length - 1] || "";

            nombre = decodeURIComponent(slug)
                .replace(/[-_]/g, " ")
                .replace(/\s+/g, " ")
                .trim();

            nombre = nombre.replace(/\b\w/g, letra => letra.toUpperCase());

        } catch (error) {
            nombre = "";
        }
    }

    if (!nombre) {
        nombre = obtenerHeader(pgn, "Opening");
    }

    if (nombre && codigo) {
        return `${nombre} · ${codigo}`;
    }

    if (nombre) return nombre;

    if (codigo) return `Apertura ECO ${codigo}`;

    return "Apertura no identificada";
}

/* =========================
   OBTENER LÍNEA DE MOVIMIENTOS
========================= */

function obtenerLinea(pgn) {
    if (!pgn) return [];

    let movimientos = pgn.replace(/\r/g, "\n");

    movimientos = movimientos.replace(
        /^\s*\[[^\]]*\]\s*$/gm,
        ""
    );

    movimientos = movimientos.replace(/\{[^}]*\}/g, "");

    let anterior;

    do {
        anterior = movimientos;
        movimientos = movimientos.replace(/\([^()]*\)/g, "");
    } while (anterior !== movimientos);

    movimientos = movimientos.replace(/\$\d+/g, "");
    movimientos = movimientos.replace(/\d+\.(\.\.)?/g, "");
    movimientos = movimientos.replace(/\b(1-0|0-1|1\/2-1\/2|\*)\b/g, "");

    movimientos = movimientos.replace(/[!?]+/g, "");

    return movimientos
        .split(/\s+/)
        .map(m => m.trim())
        .filter(m => {
            return m &&
                !/^\d+$/.test(m) &&
                !/^\.+$/.test(m);
        })
        .slice(0, 12);
}

/* =========================
   RESULTADO DEL JUGADOR
========================= */

function obtenerResultadoJugador(juego, username) {
    const usuario = username.toLowerCase();

    const blancas = juego.white?.username || "";
    const negras = juego.black?.username || "";

    let resultadoBlancas = juego.white?.result || "";
    let resultadoNegras = juego.black?.result || "";

    const pgn = juego.pgn || "";
    const resultadoPGN = obtenerHeader(pgn, "Result");

    const esBlancas = blancas.toLowerCase() === usuario;
    const esNegras = negras.toLowerCase() === usuario;

    if (!esBlancas && !esNegras) return "desconocido";

    if (resultadoPGN === "1/2-1/2") {
        return "tablas";
    }

    if (resultadoPGN === "1-0") {
        return esBlancas ? "victoria" : "derrota";
    }

    if (resultadoPGN === "0-1") {
        return esNegras ? "victoria" : "derrota";
    }

    if (esBlancas) {
        if (resultadoBlancas === "win") return "victoria";
        if (resultadoBlancas === "agreed" ||
            resultadoBlancas === "repetition" ||
            resultadoBlancas === "stalemate" ||
            resultadoBlancas === "insufficient") {
            return "tablas";
        }
        if (resultadoBlancas === "checkmated" ||
            resultadoBlancas === "resigned" ||
            resultadoBlancas === "timeout" ||
            resultadoBlancas === "lose") {
            return "derrota";
        }
    }

    if (esNegras) {
        if (resultadoNegras === "win") return "victoria";
        if (resultadoNegras === "agreed" ||
            resultadoNegras === "repetition" ||
            resultadoNegras === "stalemate" ||
            resultadoNegras === "insufficient") {
            return "tablas";
        }
        if (resultadoNegras === "checkmated" ||
            resultadoNegras === "resigned" ||
            resultadoNegras === "timeout" ||
            resultadoNegras === "lose") {
            return "derrota";
        }
    }

    return "desconocido";
}

/* =========================
   ESTADÍSTICAS
========================= */

function nuevoRegistro(nombre) {
    return {
        nombre,
        partidas: 0,
        victorias: 0,
        tablas: 0,
        derrotas: 0,
        variantes: {},
        juegos: []
    };
}

function agregarResultado(objeto, resultado) {
    objeto.partidas++;

    if (resultado === "victoria") objeto.victorias++;
    if (resultado === "tablas") objeto.tablas++;
    if (resultado === "derrota") objeto.derrotas++;
}

function construirAnalisis(partidas, usuario) {
    const aperturas = {};

    let victorias = 0;
    let tablas = 0;
    let derrotas = 0;

    partidas.forEach(juego => {
        const apertura = obtenerApertura(juego);
        const linea = obtenerLinea(juego.pgn);
        const resultado = obtenerResultadoJugador(juego, usuario);

        if (!aperturas[apertura]) {
            aperturas[apertura] = nuevoRegistro(apertura);
        }

        const registro = aperturas[apertura];

        agregarResultado(registro, resultado);

        if (resultado === "victoria") victorias++;
        if (resultado === "tablas") tablas++;
        if (resultado === "derrota") derrotas++;

        const varianteNombre = linea.length
            ? linea.join(" ")
            : "Movimientos no disponibles";

        if (!registro.variantes[varianteNombre]) {
            registro.variantes[varianteNombre] = nuevoRegistro(varianteNombre);
        }

        const variante = registro.variantes[varianteNombre];

        agregarResultado(variante, resultado);

        const datosPartida = crearDatosPartida(
            juego,
            usuario,
            resultado,
            varianteNombre
        );

        registro.juegos.push(datosPartida);
        variante.juegos.push(datosPartida);
    });

    const listaAperturas = Object.values(aperturas)
        .sort((a, b) => b.partidas - a.partidas);

    return {
        total: partidas.length,
        victorias,
        tablas,
        derrotas,
        aperturas: listaAperturas
    };
}

/* =========================
   DATOS DE CADA PARTIDA
========================= */

function crearDatosPartida(juego, usuario, resultado, variante) {
    const blancas = juego.white?.username || "Desconocido";
    const negras = juego.black?.username || "Desconocido";

    const esBlancas = blancas.toLowerCase() === usuario.toLowerCase();

    const rival = esBlancas ? negras : blancas;

    const fecha = juego.end_time
        ? new Date(juego.end_time * 1000)
        : null;

    const fechaTexto = fecha
        ? fecha.toLocaleDateString("es-AR")
        : "Fecha desconocida";

    return {
        rival,
        fecha: fechaTexto,
        resultado,
        variante,
        url: juego.url || "",
        blancas,
        negras
    };
}

/* =========================
   MOSTRAR RESULTADOS
========================= */

function mostrarResultados(perfil, estadisticas, analisis, usuario) {
    $("nombreJugador").textContent =
        perfil.username || usuario;

    $("datosJugador").textContent =
        perfil.title || "Jugador de Chess.com";

    let rating = "—";

    const posiblesRatings = [
        estadisticas.chess_blitz?.last?.rating,
        estadisticas.chess_rapid?.last?.rating,
        estadisticas.chess_bullet?.last?.rating,
        estadisticas.chess_daily?.last?.rating
    ].filter(valor => typeof valor === "number");

    if (posiblesRatings.length) {
        rating = posiblesRatings[0];
    }

    $("ratingJugador").textContent = rating;

    $("total").textContent = analisis.total;
    $("victorias").textContent = analisis.victorias;
    $("tablas").textContent = analisis.tablas;
    $("derrotas").textContent = analisis.derrotas;

    const resultadosConocidos =
        analisis.victorias + analisis.tablas + analisis.derrotas;

    const porcentaje = resultadosConocidos
        ? (
            (analisis.victorias + analisis.tablas * 0.5) /
            resultadosConocidos
        ) * 100
        : 0;

    $("porcentaje").textContent = porcentaje.toFixed(1) + "%";

    mostrarCalidad(analisis.total);
    mostrarAperturas(analisis.aperturas);
}

/* =========================
   CALIDAD DE DATOS
========================= */

function mostrarCalidad(total) {
    let texto = "";

    if (total >= 400) {
        texto = "Excelente cantidad de partidas para analizar el repertorio.";
    } else if (total >= 200) {
        texto = "Muy buena cantidad de partidas para obtener estadísticas.";
    } else if (total >= 50) {
        texto = "Cantidad suficiente para observar algunas tendencias.";
    } else {
        texto = "Hay pocas partidas. Los resultados pueden ser menos representativos.";
    }

    $("calidadDatos").textContent = texto;
}

/* =========================
   MOSTRAR APERTURAS
========================= */

function mostrarAperturas(aperturas) {
    const contenedor = $("aperturas");
    contenedor.innerHTML = "";

    if (!aperturas.length) {
        contenedor.textContent = "No se encontraron aperturas.";
        return;
    }

    aperturas.forEach((apertura, indice) => {
        const tarjeta = document.createElement("article");
        tarjeta.className = "opening-card";

        const porcentaje = calcularPorcentaje(apertura);

        const encabezado = document.createElement("div");
        encabezado.className = "opening-header";

        const titulo = document.createElement("h3");
        titulo.textContent = `${indice + 1}. ${apertura.nombre}`;

        const cantidad = document.createElement("span");
        cantidad.textContent = `${apertura.partidas} partidas`;

        encabezado.appendChild(titulo);
        encabezado.appendChild(cantidad);

        const barra = document.createElement("div");
        barra.className = "opening-bar";

        const relleno = document.createElement("div");
        relleno.className = "opening-bar-fill";
        relleno.style.width = porcentaje + "%";

        barra.appendChild(relleno);

        const estadisticas = document.createElement("div");
        estadisticas.className = "opening-stats";

        estadisticas.textContent =
            `Victorias: ${apertura.victorias} · ` +
            `Tablas: ${apertura.tablas} · ` +
            `Derrotas: ${apertura.derrotas} · ` +
            `Puntuación: ${porcentaje.toFixed(1)}%`;

        const boton = document.createElement("button");
        boton.className = "opening-button";
        boton.textContent = "Ver variantes y partidas";

        const contenido = document.createElement("div");
        contenido.className = "opening-details";
        contenido.style.display = "none";

        boton.addEventListener("click", () => {
            const abierto = contenido.style.display !== "none";

            contenido.style.display = abierto ? "none" : "block";
            boton.textContent = abierto
                ? "Ver variantes y partidas"
                : "Ocultar variantes y partidas";

            if (!abierto && !contenido.dataset.cargado) {
                crearVariantes(contenido, apertura);
                contenido.dataset.cargado = "true";
            }
        });

        tarjeta.appendChild(encabezado);
        tarjeta.appendChild(barra);
        tarjeta.appendChild(estadisticas);
        tarjeta.appendChild(boton);
        tarjeta.appendChild(contenido);

        contenedor.appendChild(tarjeta);
    });
}

/* =========================
   MOSTRAR VARIANTES
========================= */

function crearVariantes(contenedor, apertura) {
    const variantes = Object.values(apertura.variantes)
        .sort((a, b) => b.partidas - a.partidas);

    if (!variantes.length) {
        contenedor.textContent = "No hay variantes disponibles.";
        return;
    }

    variantes.forEach((variante, indice) => {
        const tarjeta = document.createElement("div");
        tarjeta.className = "variant-card";

        const titulo = document.createElement("h4");
        titulo.textContent = `Variante ${indice + 1}`;

        const movimientos = document.createElement("p");
        movimientos.textContent = variante.nombre;

        const estadisticas = document.createElement("p");

        const porcentaje = calcularPorcentaje(variante);

        estadisticas.textContent =
            `${variante.partidas} partidas · ` +
            `${variante.victorias} victorias · ` +
            `${variante.tablas} tablas · ` +
            `${variante.derrotas} derrotas · ` +
            `${porcentaje.toFixed(1)}% de puntuación`;

        const boton = document.createElement("button");
        boton.className = "opening-button";
        boton.textContent = "Ver partidas";

        const lista = document.createElement("div");
        lista.className = "games-list";
        lista.style.display = "none";

        boton.addEventListener("click", () => {
            const abierto = lista.style.display !== "none";

            lista.style.display = abierto ? "none" : "block";
            boton.textContent = abierto ? "Ver partidas" : "Ocultar partidas";

            if (!abierto && !lista.dataset.cargado) {
                variante.juegos.forEach(juego => {
                    lista.appendChild(crearPartida(juego));
                });

                lista.dataset.cargado = "true";
            }
        });

        tarjeta.appendChild(titulo);
        tarjeta.appendChild(movimientos);
        tarjeta.appendChild(estadisticas);
        tarjeta.appendChild(boton);
        tarjeta.appendChild(lista);

        contenedor.appendChild(tarjeta);
    });
}

/* =========================
   CREAR PARTIDA
========================= */

function crearPartida(juego) {
    const tarjeta = document.createElement("div");
    tarjeta.className = "game-card";

    const resultado = document.createElement("strong");

    if (juego.resultado === "victoria") {
        resultado.textContent = "Victoria";
        resultado.className = "result-win";
    } else if (juego.resultado === "derrota") {
        resultado.textContent = "Derrota";
        resultado.className = "result-loss";
    } else if (juego.resultado === "tablas") {
        resultado.textContent = "Tablas";
        resultado.className = "result-draw";
    } else {
        resultado.textContent = "Resultado desconocido";
    }

    const rival = document.createElement("span");
    rival.textContent = "Rival: " + juego.rival;

    const fecha = document.createElement("span");
    fecha.textContent = "Fecha: " + juego.fecha;

    tarjeta.appendChild(resultado);
    tarjeta.appendChild(rival);
    tarjeta.appendChild(fecha);

    if (
        juego.url &&
        /^https:\/\/www\.chess\.com\/game\//i.test(juego.url)
    ) {
        const enlace = document.createElement("a");
        enlace.href = juego.url;
        enlace.target = "_blank";
        enlace.rel = "noopener noreferrer";
        enlace.textContent = "Abrir partida en Chess.com";

        tarjeta.appendChild(enlace);
    }

    return tarjeta;
}

/* =========================
   PORCENTAJE
========================= */

function calcularPorcentaje(registro) {
    const total =
        registro.victorias +
        registro.tablas +
        registro.derrotas;

    if (!total) return 0;

    return (
        (registro.victorias + registro.tablas * 0.5) /
        total
    ) * 100;
}

/* =========================
   SEGURIDAD HTML
========================= */

function escapeHTML(texto) {
    return String(texto).replace(/[&<>"']/g, caracter => {
        const entidades = {
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#039;"
        };

        return entidades[caracter];
    });
}

/* =========================
   BUSCAR CON ENTER
========================= */

$("usuario").addEventListener("keydown", evento => {
    if (evento.key === "Enter") {
        analizar();
    }
});
