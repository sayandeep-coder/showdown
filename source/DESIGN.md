# Design plan

## The idea: a train map above a taxi dashboard

Everyone in Mumbai reads one map every day: the line map above a local train's doors. It runs left to
right, with the stations in order. Our 8 stores stand along the Central line, so on a wide screen the
real map is turned the same way, with north to the right. The stores fill the width and every bike is
big enough to see. On a phone, held upright, north is up again. A needle always shows north.

Under the map is a kaali-peeli taxi dashboard: black, one yellow line, switches, and a fare meter with
rolling number drums. The meter compares the two methods, digit by digit.

Everything else stays quiet. The map is the product.

## Colours

| Name | Hex | Used for |
|---|---|---|
| Overcast | `#B7C4C6` | Dry land at dusk. Rain makes the whole map darker and wetter |
| Creek | `#8BA8B4` | Water |
| Flood ink | `#062C40` | Waiting orders only: the more orders, the darker the hexagon |
| Tar | `#141B1E` | Dashboard, boundaries, text |
| Taxi yellow | `#F2B100` | Our engine: its riders, its scores, its switches |
| Raincoat white | `#EFF3F1` | Nearest rider: its riders and its scores. Also switches that change the evening |
| Brake light | `#C8321F` | A closed store |

Colour never works alone. Hexagons and stores show the number waiting, switches have a knob that moves,
and each map has its method's name on it.

## Type

Anek Latin by Ek Type, a Mumbai foundry. Narrow for store names and buttons, tabular figures everywhere.

## Marks on the map

- Hexagon: darker with more waiting orders, with the number when there are two or more
- Thick line: groups the hexagons one store serves. It moves when the engine sends orders elsewhere
- Yellow rim and a dashed line: this hexagon has just changed store
- Store: a roof that fills with flood ink as orders wait, with the number
- Bike with rider: on the road. The box shows 1, 2 or 3 orders. Dark flat box: empty
- Bike without rider, parked beside a store: idle

## Layout

    +----------------------------------------------------------------+
    | Waterline 18:47            Surge -- Areas -- Riders -- Orders   |
    | status line v (log)        detected moved    borrowed  grouped  |
    |                                                             N  |
    |                       map, edge to edge                     +  |
    |                                                             -  |
    |                                 Simulated data, (c) OSM        |
    +================================================================+
    | meter: 2 methods x 4 scores | evening | our switches | play     |
    +----------------------------------------------------------------+

Compare slides a second, matching map in from the left. Both maps share one camera.

## Movement

Everything that moves is the simulation: bikes, boundaries, hexagons, digits. Bikes follow real streets
and keep to the left. Where a bike is along its trip always comes from the engine. With reduced motion,
the camera jumps instead of gliding, digits change without rolling, and no rain is drawn falling.
