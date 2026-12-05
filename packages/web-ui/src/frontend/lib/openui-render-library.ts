import { defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { type ComponentType, createElement, lazy, Suspense, useContext } from "react";
import { useTranslation } from "react-i18next";
import type { z } from "zod";

import { openUiLibrary as schemaLibrary } from "../../shared/openui-library";
import { scenarioComponents } from "../../shared/openui-scenarios";
import { MapPanelContext } from "./map-panel-context";

const MapView = lazy(() => import("../components/openui/MapView"));

const ScenarioLoading = () => {
  const { t } = useTranslation();
  return createElement("p", { role: "status" }, t("openUi.loadingCard"));
};

const withView = <Schema extends z.ZodObject>(
  definition: { name: string; props: Schema; description: string },
  view: ComponentType<z.infer<Schema>>,
) =>
  defineComponent({
    ...definition,
    component: ({ props }) => {
      const parsed = definition.props.safeParse(props);
      return parsed.success
        ? createElement(
            Suspense,
            { fallback: createElement(ScenarioLoading) },
            createElement(view, parsed.data),
          )
        : null;
    },
  });

const routeMapDefinition = scenarioComponents.RouteMap.definition;

const routeMap = defineComponent({
  ...routeMapDefinition,
  component: ({ props, bindSource }) => {
    const streaming = useIsStreaming();
    const openMap = useContext(MapPanelContext);
    const id = bindSource?.()["data-openui-source"];
    const parsed = routeMapDefinition.props.safeParse(props);
    if (!parsed.success) return null;
    const map = parsed.data;
    return createElement(
      Suspense,
      { fallback: createElement(ScenarioLoading) },
      createElement(MapView, {
        ...map,
        streaming,
        onOpenInPanel:
          openMap && id
            ? () => openMap({ id, title: map.title, content: { kind: "map", map } })
            : undefined,
      }),
    );
  },
});

export const openUiLibrary = schemaLibrary.extend!({
  components: {
    override: [
      routeMap,
      withView(
        scenarioComponents.StepGuide.definition,
        lazy(() => import("../components/openui/StepGuide")),
      ),
      withView(
        scenarioComponents.Countdown.definition,
        lazy(() => import("../components/openui/Countdown")),
      ),
      withView(
        scenarioComponents.ScaledList.definition,
        lazy(() => import("../components/openui/ScaledList")),
      ),
      withView(
        scenarioComponents.ColorSwatch.definition,
        lazy(() => import("../components/openui/ColorSwatch")),
      ),
      withView(
        scenarioComponents.SearchImage.definition,
        lazy(() => import("../components/openui/SearchImage")),
      ),
      withView(
        scenarioComponents.SalesScenario.definition,
        lazy(() => import("../components/openui/SalesScenario")),
      ),
      withView(
        scenarioComponents.DrumLab.definition,
        lazy(() => import("../components/openui/DrumLab")),
      ),
    ],
  },
});
