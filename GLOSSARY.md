# Rattle Web Framework

RWF helps developers and their coding agents build web applications in Rattle.

## Language

**Starter**:
The minimal RWF project a developer can adapt into their first site.
_Avoid_: Journal, demo site

**Journal**:
The example publishing application that demonstrates RWF features together.
_Avoid_: Starter

**View component**:
A reusable part of a page whose inputs are the parameters of an ordinary function that returns HTML.
_Avoid_: Web Component

**Shared layout**:
The part of the page that surrounds the changing content and belongs to both the current route and the destination route.
_Avoid_: Page content

**Route loading view**:
The temporary view of a destination page while its content is pending, whether the reader opens it directly, reloads it or follows a link.
_Avoid_: Component loading indicator

**Route URL**:
A destination built from a declared route and its parameters. A link and a form can share the same destination while requesting different operations.
_Avoid_: Operation
