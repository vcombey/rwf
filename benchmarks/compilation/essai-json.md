# Premier essai de cache JSON

Cet essai précède le format final. Voir la [comparaison finale](comparaison.md) pour les résultats de la version livrée.

À 300 routes, après un changement de titre, le générateur passe de **4,33 s à 0,61 s** sur le scénario où chaque page réutilise la même requête paramétrée. Le nouveau générateur sans cache entre deux éditions descend déjà à **0,68 s**. La plus grande partie du gain vient donc des optimisations qui fonctionnent aussi à froid. Il serait trompeur d’attribuer ce facteur sept au seul cache.

## Résultats appariés

Secondes murales, médianes de trois passages à chaud. Le premier passage pour chaque taille est unique. Les fichiers [30 et 300 routes](results-paired.jsonl) contiennent les mesures individuelles et les contrôles d’identité. « Complet » utilise le nouveau compilateur sans réutilisation entre éditions. « Incrémental » active le cache. La dernière colonne mesure du début de la génération incrémentale à la réponse sur entrée standard, hors préparation des fichiers.

| Routes | État | Avant | Complet | Incrémental | Jusqu’au rejeu |
|---:|---|---:|---:|---:|---:|
| 30 | Froid | 1,316 | 0,974 | 1,177 | 29,833 |
| 30 | Identique | 0,727 | 0,399 | 0,798 | 1,266 |
| 30 | Titre modifié | 1,680 | 0,740 | 0,607 | 1,798 |
| 300 | Froid | 4,898 | 1,087 | 0,771 | 37,253 |
| 300 | Identique | 3,994 | 0,834 | 0,673 | 1,435 |
| 300 | Titre modifié | 4,327 | 0,679 | 0,614 | 2,703 |

À 300 routes, les trois éditions vont de 3,411 à 5,906 s avant et de 0,485 à 1,022 s après. Le cache réutilise 301 modules sur 302 pour une édition et les 302 sans changement. La préparation hôte passe de 2,888 à 0,437 s sur un essai. À 30 routes, le passage identique est plus lent avec le cache. La sérialisation et la lecture d’un instantané ont un coût.

[La première série](README.md) donnait 4,54 s de génération à 300 routes après édition. Les 4,33 s de ce tableau proviennent du nouveau passage de référence, dans les mêmes conteneurs que la version modifiée. Les deux séries ont subi des charges concurrentes différentes.

À 3 000 routes, un essai sans changement a demandé 3,958 s avec le cache JSON contre 1,459 s en génération complète optimisée. Pour l’édition du titre, ces durées étaient respectivement de 1,385 et 1,357 s. [Mesures 3 000](results-paired-3000.jsonl).

Les [trois premières éditions avec 300 textes SQL différents](results-distinct.jsonl) ont pris de 1,166 à 2,739 s en génération incrémentale, avec une médiane de 2,330 s contre 1,825 s avant modification. [Sept répétitions supplémentaires](results-distinct-repeat.jsonl) conservent les observations faites avant de remplacer le JSON, pendant lesquelles les tests de compatibilité ont aussi tourné. Ces essais ne sont pas agrégés aux mesures du format final.
