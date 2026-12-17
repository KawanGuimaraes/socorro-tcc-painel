// Aplica o tema salvo antes de desenhar a página (evita piscar).
(function () {
  var t = localStorage.getItem("tema");
  if (!t) t = matchMedia("(prefers-color-scheme: dark)").matches ? "escuro" : "claro";
  document.documentElement.dataset.tema = t;
})();
