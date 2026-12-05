/*
  A magazine description shaped as Mixam's is (./catalog's PRODUCT_URL, as
  read on 2026-12-05), cut down to what the tests need: two sizes, a coated
  and an uncoated paper, the four bindings, and covers (satin, gloss and
  uncoated) that can and can't be laminated. The ids are Mixam's.
*/

const pageCounts = (pur = 1000) => [
  { bindingType: "STAPLED", min: 4, increment: 4, max: 100 },
  { bindingType: "PUR", min: 16, increment: 4, max: pur },
  { bindingType: "WIRO", min: 4, increment: 4, max: 620 },
  { bindingType: "COIL", min: 4, increment: 4, max: 1100 },
];

export const inventedProduct = {
  standardSizes: [
    {
      standardSize: "IN_5_5_X_8_5",
      format: 5,
      name: "Digest",
      santaDefault: true,
    },
    { standardSize: "IN_8_5_X_11", format: 4, name: "Letter" },
    { standardSize: "NONE", format: 4, name: "A4" },
  ],
  substrateTypes: [
    {
      id: 1,
      label: "Satin",
      substrateGroup: "COATED",
      allowLamination: true,
      substrateColours: [
        {
          colour: "NONE",
          weights: [
            { id: 7, label: "70lb Text", pageCounts: pageCounts() },
            {
              id: 8,
              label: "80lb Text",
              santaDefault: true,
              pageCounts: pageCounts(864),
            },
          ],
        },
      ],
    },
    {
      id: 3,
      label: "Uncoated",
      substrateGroup: "UNCOATED",
      allowLamination: false,
      substrateColours: [
        {
          colour: "NONE",
          weights: [
            {
              id: 108,
              label: "80lb Text",
              /* staples only, so a binding can be ruled out by the paper */
              pageCounts: [
                { bindingType: "STAPLED", min: 4, increment: 4, max: 64 },
              ],
            },
          ],
        },
        /* coloured stock, which Print Pricing leaves out */
        { colour: "IVORY", weights: [{ id: 999, label: "80lb Text" }] },
      ],
    },
  ],
  coverSubstrateTypes: [
    {
      id: 1,
      label: "Satin",
      substrateGroup: "COATED",
      santaDefault: true,
      allowLamination: true,
      substrateColours: [
        {
          colour: "NONE",
          weights: [
            {
              id: 1,
              label: "80lb Cover",
              santaDefault: true,
              supportsLamination: true,
            },
            { id: 2, label: "100lb Cover", supportsLamination: true },
          ],
        },
      ],
    },
    {
      id: 2,
      label: "Gloss",
      substrateGroup: "COATED",
      allowLamination: true,
      substrateColours: [
        {
          colour: "NONE",
          weights: [{ id: 1, label: "80lb Cover", supportsLamination: true }],
        },
      ],
    },
    {
      id: 3,
      label: "Uncoated",
      substrateGroup: "UNCOATED",
      allowLamination: false,
      substrateColours: [
        {
          colour: "NONE",
          weights: [
            { id: 102, label: "80lb Cover", supportsLamination: false },
          ],
        },
      ],
    },
  ],
  boundMetadata: {
    bindingTypeOptions: [
      { bindingType: "STAPLED", label: "Staple", separateCover: "OPTIONAL" },
      { bindingType: "PUR", label: "Perfect (PUR)", separateCover: "REQUIRED" },
      { bindingType: "WIRO", label: "Wire-O", separateCover: "OPTIONAL" },
      { bindingType: "COIL", label: "Spiral", separateCover: "OPTIONAL" },
    ],
  },
  laminationMetadata: {
    coverOptions: [
      { lamination: "NONE", label: "None" },
      { lamination: "GLOSS", label: "Gloss Lamination", santaDefault: true },
      { lamination: "MATT", label: "Matte Lamination" },
    ],
  },
  copiesMetadata: { minimumValue: 1, maximumValue: 100000 },
  initialSpecification: {
    copies: 100,
    components: [
      {
        componentType: "BOUND",
        standardSize: "IN_5_5_X_8_5",
        format: 5,
        pages: 8,
        substrate: { typeId: 1, weightId: 8 },
      },
    ],
  },
};
