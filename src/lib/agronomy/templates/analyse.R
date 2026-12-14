# Analyse des relevés agronomiques - Arbre Bio Africa
# Ouvrez agronomie.Rproj dans RStudio (ou le dossier dans VS Code), puis lancez ce script.
# R seul suffit : aucun paquet à installer. Les résultats vont dans le dossier « resultats ».

# ---- Réglages ----
variable_etude <- "yield.yield_t_ha"   # identifiants : voir donnees/variables.csv
groupe         <- "treatment"          # "treatment" (modalité d'essai), "code" (parcelle) ou "crop" (culture)

# ---- Lecture ----
racine <- if (dir.exists("donnees")) "." else ".."
lire <- function(nom) {
  read.csv(file.path(racine, "donnees", paste0(nom, ".csv")), fileEncoding = "UTF-8-BOM", encoding = "UTF-8",
           na.strings = "", stringsAsFactors = FALSE)
}
plots        <- lire("plots")
cycles       <- lire("cycles")
records      <- lire("records")
variables    <- lire("variables")
measurements <- lire("measurements")
season       <- lire("season")
satellite    <- lire("satellite")
measurements$record_date <- as.Date(measurements$record_date)
satellite$acquired_on    <- as.Date(satellite$acquired_on)

sortie <- file.path(racine, "resultats")
dir.create(sortie, showWarnings = FALSE)
ecrire <- function(x, nom) write.csv(x, file.path(sortie, nom), row.names = FALSE, na = "", fileEncoding = "UTF-8")

if (nrow(measurements) == 0) {
  message("Aucune mesure dans cet export : élargissez la période ou incluez les relevés à valider.")
} else {
  m <- merge(measurements, plots[, c("plot_id", "code", "name")], by = "plot_id")
  m <- merge(m, records[, c("record_id", "treatment")], by = "record_id")

  # ---- 1. Statistiques de chaque variable par parcelle ----
  resume <- do.call(rbind, lapply(split(m, list(m$code, m$variable_id), drop = TRUE), function(d) {
    data.frame(code = d$code[1], variable_id = d$variable_id[1], n = nrow(d), moyenne = mean(d$value),
               ecart_type = sd(d$value), cv_pct = 100 * sd(d$value) / abs(mean(d$value)),
               minimum = min(d$value), mediane = median(d$value), maximum = max(d$value))
  }))
  ecrire(resume, "statistiques.csv")

  # ---- 2. Variable étudiée : comparaison des groupes ----
  d <- m[m$variable_id == variable_etude & !is.na(m[[groupe]]), ]
  info <- variables[variables$variable_id == variable_etude, ]
  titre <- if (nrow(info)) paste0(info$label_fr, ifelse(is.na(info$unit), "", paste0(" (", info$unit, ")"))) else variable_etude
  d$g <- factor(d[[groupe]])
  effectifs <- table(d$g)
  d <- droplevels(d[d$g %in% names(effectifs)[effectifs >= 2], ])

  if (nlevels(d$g) >= 2 && var(d$value) > 0) {
    modele <- aov(value ~ g, data = d)
    tukey <- as.data.frame(TukeyHSD(modele)$g)
    ecrire(data.frame(comparaison = rownames(tukey), tukey, check.names = FALSE), "tukey.csv")
    capture.output({
      cat("Variable :", titre, "\nGroupes :", groupe, "\n\n")
      print(summary(modele))
      cat("\nConditions de validité (p < 0,05 = condition non remplie) :\n")
      if (length(residuals(modele)) >= 3 && length(residuals(modele)) <= 5000) print(shapiro.test(residuals(modele)))
      if (all(tapply(d$value, d$g, var) > 0)) print(bartlett.test(value ~ g, data = d))
      cat("\nSans ces conditions, utiliser ce test :\n")
      print(kruskal.test(value ~ g, data = d))
    }, file = file.path(sortie, "anova.txt"))
  } else {
    message("Pas assez de données pour comparer les groupes de « ", variable_etude, " » (2 groupes d'au moins 2 mesures).")
  }

  # ---- 3. Corrélations entre variables (moyennes par parcelle et par mois) ----
  m$mois <- format(m$record_date, "%Y-%m")
  large <- tapply(m$value, list(paste(m$code, m$mois), m$variable_id), mean)
  utiles <- colSums(!is.na(large)) >= 5
  if (sum(utiles) >= 2) {
    x <- large[, utiles, drop = FALSE]
    x <- x[, apply(x, 2, sd, na.rm = TRUE) > 0, drop = FALSE]
    if (ncol(x) >= 2) {
      co <- suppressWarnings(cor(x, use = "pairwise.complete.obs"))
      ecrire(data.frame(variable_id = rownames(co), co, check.names = FALSE), "correlations.csv")
    }
  }

  # ---- 4. Graphiques ----
  pdf(file.path(sortie, "graphiques.pdf"), width = 10, height = 6)
  e <- m[m$variable_id == variable_etude, ]
  if (nrow(e)) {
    codes <- sort(unique(e$code)); couleurs <- hcl.colors(max(2, length(codes)), "Dark 3")
    plot(e$record_date, e$value, type = "n", xlab = "Date", ylab = titre, main = "Suivi par parcelle")
    for (i in seq_along(codes)) {
      p <- e[e$code == codes[i], ]; p <- p[order(p$record_date), ]
      lines(p$record_date, p$value, type = "b", pch = 19, col = couleurs[i])
    }
    legend("topleft", codes, col = couleurs, lty = 1, pch = 19, bty = "n")
  }
  if (nlevels(d$g) >= 2) boxplot(value ~ g, data = d, xlab = groupe, ylab = titre, main = "Comparaison des groupes", col = "#8fd19e")
  for (k in unique(satellite$index_name)) {
    s <- merge(satellite[satellite$index_name == k, ], plots[, c("plot_id", "code")], by = "plot_id")
    codes <- sort(unique(s$code)); couleurs <- hcl.colors(max(2, length(codes)), "Dark 3")
    plot(s$acquired_on, s$mean, type = "n", xlab = "Date", ylab = toupper(k), main = paste(toupper(k), "moyen (Sentinel-2)"))
    for (i in seq_along(codes)) {
      p <- s[s$code == codes[i], ]; p <- p[order(p$acquired_on), ]
      lines(p$acquired_on, p$mean, type = "b", pch = 19, col = couleurs[i])
    }
    legend("topleft", codes, col = couleurs, lty = 1, pch = 19, bty = "n")
  }
  if (dev.cur() > 1) dev.off()
  message("Terminé : voir le dossier « resultats ».")
}
