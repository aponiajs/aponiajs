# Views and HTML Templates

Use `@aponiajs/view` when a controller needs to send server-rendered HTML. The Blade engine combines data from the controller with templates that define layouts, sections, components, props, and slots. The response carries `text/html; charset=utf-8`.

## Laravel-style MVC

Keep a feature's views beside its model, controller, and service. In the articles feature, the service supplies article data, the controller selects a view, and files under `src/articles/views/` define the markup. In `src/app.module.ts`, select Blade and use `src/` as the template root.

```ts
import { Module } from "@aponiajs/common";
import { ViewModule } from "@aponiajs/view";
import { ArticlesModule } from "./articles/articles.module.ts";

@Module({
  imports: [
    ViewModule.forRoot({
      defaultEngine: "blade",
      rootDir: import.meta.dir,
    }),
    ArticlesModule,
  ],
})
export class AppModule {}
```

In `src/articles/articles.controller.ts`, return `view()` to produce an HTML `Response` directly. A route using `@Render()` returns the data object for the platform to render. The example uses both forms and returns a small fragment from its delete action.

```ts
import { Controller, Delete, Get, Param, Render } from "@aponiajs/common";
import { fragment, view } from "@aponiajs/view";
import { ArticlesService } from "./articles.service.ts";

@Controller("articles")
export class ArticlesController {
  constructor(private readonly service: ArticlesService) {}

  @Get()
  index() {
    const articles = this.service.findAll();
    return view("articles.views.index", { title: "Articles", articles });
  }

  @Get("decorated")
  @Render("articles.views.index")
  decorated() {
    const articles = this.service.findAll();
    return { title: "Articles", articles };
  }

  @Get(":id")
  show(@Param("id") id: string) {
    const article = this.service.findOne(id);
    return view("articles.views.detail", { article, title: article?.title ?? "Article" });
  }

  @Delete(":id")
  remove(@Param("id") id: string) {
    this.service.remove(id);
    return fragment("<p>Article deleted successfully</p>");
  }
}
```

Create `src/articles/views/index.blade.html` and a layout at `src/layouts/app.html`. The layout uses `@yield('content')` to insert the feature template's section. The list renders one link per article returned by the service.

```html
@extends('layouts.app') @section('content')
<div id="articles-container">
  <h1>{{ title }}</h1>
  <ul>
    @foreach(articles as article)
    <li><a href="/articles/{{ article.id }}">{{ article.title }}</a></li>
    @endforeach
  </ul>
</div>
@endsection
```

Blade converts dots in a template name to path separators. `articles.views.index` resolves to the feature template above in the example. Blade tries `.blade.html` and `.html` candidates in the source tree and under the configured view root, which defaults to `views/` under the working directory. An explicit path such as `./views/index.blade.html` resolves from the working directory.

With the example running, `GET /articles` returns `200` with a full HTML page. The layout supplies the document shell and the feature template supplies the list.

## Automatic HTMX adaptation

A request from HTMX often needs the section that will replace part of the page. Elysia's `@Render()` hook checks for `HX-Request: true` and sets `fragment: true` for the renderer. Blade skips the outer `@extends` layout and returns the inner section content. In the example, `GET /articles/decorated` with that header returns the article list without the document shell.

The standalone `view()` helper uses the options passed to it. For a request-driven fragment on this path, check the request with `isHtmxRequest()` and pass the result as the `fragment` option. Use `fragment()` when the response already consists of trusted HTML, as in this delete action.

```ts
@Delete(":id")
remove(@Param("id") id: string) {
  this.service.remove(id);
  return fragment("<p>Article deleted successfully</p>");
}
```

### Directives

Use a layout for markup shared across pages. Use an include for a reusable template and a component for markup that accepts props and a slot.

| Directive                                  | Behavior                                                     |
| ------------------------------------------ | ------------------------------------------------------------ |
| `@extends('layouts.app')`                  | Selects the outer layout.                                    |
| `@section('name') ... @endsection`         | Defines a named block for the layout.                        |
| `@yield('name', 'fallback')`               | Inserts the named block or its optional fallback.            |
| `@include('partials.nav', { key: value })` | Renders another template with additional data.               |
| `<x-alert type="info">slot</x-alert>`      | Renders `components/alert.html` with props and slot content. |
| `{{ value }}`                              | Escapes the value for HTML output.                           |
| `{!! value !!}`                            | Inserts trusted HTML as supplied.                            |
| `@if(expr) ... @else ... @endif`           | Selects a branch according to the expression.                |
| `@unless(expr) ... @endunless`             | Renders the block when the expression is false.              |
| `@foreach(items as item) ... @endforeach`  | Renders the block for each item.                             |

Blade caches compiled expressions in memory. Template source caching is enabled by default. Shared data and cache settings belong to the engine registration. See the [view package options](../../packages/view/README.md).

## Adapters

The `Response` from `view()` or `fragment()` works with Elysia, Hono, H3, Node, Deno, Nitro, Web Fetch, and AWS Lambda payload format 2.0. The standalone `view()` helper takes its engine from the most recent registration in the process. Use the injected `ViewService` when a test or application needs the engine from its own container.

Decorator-based rendering uses the platform's renderer. Elysia resolves `VIEW_ENGINE` from the controller's module at boot and rejects the boot with `MISSING_PROVIDER` if the engine is unavailable. Hono, H3, Node, and Deno pass the template, handler data, and declared options to `renderView` in the application options. To request a fragment on these platforms, declare `@Render(template, { fragment: true })` and have the callback forward the options to Blade. For a request-dependent fragment, use `view()` with the header check above. A decorated route on Hono, H3, Node, or Deno without `renderView` returns `500` with code `VIEW_ENGINE_MISSING`. See [Platform Adapters](../platforms/adapters.md).

## Security

Keep template names and Blade expressions under application control. Pass request values through template data and use `{{ value }}` to escape them. Blade compiles template expressions into functions. Once a value is rendered, Blade treats it as output, even if it contains `{{ ... }}`. Reserve `{!! value !!}` and `fragment()` for trusted markup.

`ViewModule.forRoot()` uses `HtmlViewEngine` when no engine is selected. It escapes all substitutions and recognizes flat placeholder names. It leaves `{{ user.name }}` literal. Select Blade when you need nested paths or the raw-output directive. An invalid registration throws `INVALID_CONFIGURATION_VALUE`. A missing Blade template raises a rendering error, which a compiled HTTP route normally reports as `500`.

## Runnable examples

Start the [Blade MVC example](../../examples/mvc/README.md) with `bun run example:mvc`. Open `/articles` to see the full page, then request `/articles/decorated` with `HX-Request: true` to see just the list section. Run `bun run --cwd examples/mvc test:e2e` to check both responses, the detail page, and the delete fragment. See the [view package](../../packages/view/README.md) for the registration options.
