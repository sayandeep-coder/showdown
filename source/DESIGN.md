# Design plan

## The idea: a flood gauge

Mumbai measures a bad monsoon evening with painted posts at the roadside that show how deep the
water is. Here one store is drowning in orders, so a flood gauge stands between the two maps.
The water on each side is the number of orders still waiting in the stores. As on a real post, a
high-water mark stays behind after the water has gone.

The post is painted kaali-peeli, the black and yellow of the city's taxis: black on today's side,
yellow on ours. Those two colours mean the two methods everywhere on the page.

Everything else stays quiet: flat panels, thin rules, no shadows, no decoration.

## Colours

| Name | Hex | Used for |
|---|---|---|
| Wet tar | `#1C2A30` | Text, lines, and today's method |
| Taxi yellow | `#E5A000` | Our engine, always with a wet tar outline |
| Overcast | `#D3DBDC` | Page background: a grey monsoon evening, not black and not cream |
| Pavement | `#F1F4F3` | Maps and panels |
| Flood | `#D3E6EC` to `#0B4560` | Waiting orders only, light to dark |
| Brake light | `#B3261E` | Late or lost orders only, always with a different shape or a word |

Checked with a colour-blindness simulation: wet tar and taxi yellow differ by 38 or more in every
case (8 is enough). Yellow on pavement has low contrast on its own, so it always has a dark outline
and a label next to it, and no text is ever yellow.

## Type

Anek Latin by Ek Type, a Mumbai foundry. One variable font: its narrow width fits big numbers and
store names into small spaces, its normal width sets the sentences. Tabular figures, so numbers do
not jump.

## Layout

    +--------------------------------------------------------------------+
    | Waterline   what this is                         18:47  state      |
    | store  size  [Start surge] | rain | close store |  pause speed ... |
    +---------------------+----------+---------------------+-------------+
    | Today's method  46% |          | Our engine      78% | Test 3 plans|
    |                     |  flood   |                     |-------------|
    |        map          |  gauge   |        map          | Why         |
    |                     |          |                     |             |
    |                     | scores   |                     |-------------|
    |                     | L name R |                     | Activity    |
    +---------------------+----------+---------------------+-------------+
      below: orders waiting over time, 40 unseen runs, data, assumptions, next steps

The study area is tall and narrow (9 km by 16 km), so two maps fit side by side even on a phone.
There the gauge shrinks to a thin post between them and the panel moves underneath.

## Map marks

- Hexagon: tinted by how many of its customers are waiting for an order to leave a store
- White square: a waiting order. Red diamond: waiting more than 15 minutes
- Filled dot: rider with bags. Hollow dot: rider without bags, so idle riders are easy to count
- White box with a name: store. Black label: surge. Crossed box: closed

## Would this suit any other dashboard?

First draft: two maps under a row of score cards. Yes, that would have suited anything, so the cards
went. A flood gauge painted like a taxi only makes sense for this problem in this city.
