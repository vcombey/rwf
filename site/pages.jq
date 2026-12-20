# Keep both languages on the same set of routes and section anchors.
def tr: if $locale=="fr" then .[1] else .[0] end;
def translate: gsub("\\{\\{(?<english>[^{}|]+)\\|(?<french>[^{}|]+)\\}\\}"; if $locale=="fr" then .french else .english end);
def nav($current):
  "<nav class=\"side\" aria-label=\"Guide\">" +
  ([ $groups[] as $group | "<h3>"+($group.name|tr)+"</h3>"+
    ([$group.pages[] | "<a href=\"@lang/chapitres/"+.slug+"/\""+
        (if .slug==$current then " aria-current=\"page\"" else "" end)+">"+(.title|tr)+"</a>"]|join(""))]|join(""))+"</nav>";
def search: "<div class=\"searchbox\"><input type=\"search\" placeholder=\"{{Search the guide…|Rechercher dans le guide…}}\" aria-label=\"{{Search|Recherche}}\"></div><div class=\"results\" data-results aria-live=\"polite\"></div>";
def block($code): "<pre><code>"+($code|@html)+"</code></pre>";
def example($page):
  if $page.file then
    ($files[0][$page.file] // error($page.file)) as $source |
    "<a class=\"file\" href=\"@lang/code/#"+$page.file+"\">"+$page.file+" ↗</a>" +
    block(if $page.lines then ($source|split("\n")|.[$page.lines[0]-1:$page.lines[1]]|join("\n")) else $source end)
  else block($page.sample) end;
def chapter($page):
  "<div class=\"wrap manual\">" + nav($page.slug) + "<article class=\"prose\"><a class=\"eyebrow\" href=\"@lang/guide/\">← Guide</a><h1>"+($page.title|tr)+"</h1>"+
  "<p class=\"intro\">"+($page.intro|tr)+"</p>" +
  "<h2 id=\"example\">"+($page.section|tr)+"</h2>" + example($page) +
  "<p>"+($page.detail|tr)+"</p>" +
  ([$page.steps[]? | "<h2 id=\""+.id+"\">"+(.title|tr)+"</h2>"+example(.)+"<p>"+(.detail|tr)+"</p>"]|join("")) +
  "<h2 id=\"troubleshooting\">{{Troubleshooting|Dépannage}}</h2><ul>"+([$page.tips[]|"<li>"+tr+"</li>"]|join(""))+"</ul>" +
  "<div class=\"chapter-nav\">" +
  ([ $groups[].pages[].slug] as $order | ($order | index($page.slug)) as $i |
    if $i>0 then "<a href=\"@lang/chapitres/"+$order[$i-1]+"/\">← {{Previous|Précédent}}</a>" else "<span></span>" end +
    if $i<($order|length)-1 then "<a href=\"@lang/chapitres/"+$order[$i+1]+"/\">{{Next|Suivant}} →</a>" else "<a href=\"@lang/guide/\">Guide ↑</a>" end) +
  "</div></article></div>";
def guide:
  "<div class=\"wrap guide\"><div class=\"eyebrow\">Rattle Web Framework</div><h1>{{Developer guide|Guide de développement}}</h1>" + search +
  "<div class=\"directory\">" + ([ $groups[]|"<section><h2>"+(.name|tr)+"</h2>"+
     ([.pages[]|"<a href=\"@lang/chapitres/"+.slug+"/\">"+(.title|tr)+"<span>↗</span></a>"]|join(""))+"</section>"]|join(""))+"</div></div>";
def chapter_results:
  [$groups[].pages[] |
    ([.slug, (.title|tr), (.intro|tr), (.section|tr), (.detail|tr), (.tips[]|tr),
      (.steps[]? | (.title|tr), (.detail|tr))] | join(" ") | gsub("<[^>]+>";" ") | @html) as $terms |
    "<li data-search-text=\""+$terms+"\"><a href=\"@lang/chapitres/"+.slug+"/\">"+
      (.title|tr|@html)+"</a><p>"+(.intro|tr|@html)+"</p></li>"] | join("\n");
def render($path;$title;$body):
  (if $locale=="fr" then "/fr" else "" end) as $prefix |
  (if $locale=="fr" then "" else "/fr" end) as $other |
  (if $path=="" then $body else $shell|sub("@body";$body) end |
    translate|gsub("@title";$title)|gsub("@locale";$locale)|
    gsub("@other";$base+$other+"/"+$path)|gsub("@lang";$base+$prefix)|gsub("@root";$base)) as $result |
  {path:($prefix+"/"+$path+"index.html"), body:$result};

render("";"RWF — The Singularity Framework";($landing|sub("@chapters";chapter_results)|sub("@count";([$groups[].pages[]]|length|tostring)))),
render("guide/";"Guide · RWF";guide),
render("recherche/";"RWF · "+(["Search","Recherche"]|tr);guide),
render("code/";"Code · RWF";$explorer),
( $groups[].pages[]| . as $page | render("chapitres/"+.slug+"/";(.title|tr)+" · RWF";chapter($page)))
