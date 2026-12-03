//! SIGN-031/035: PDF-coordinate geometry and frozen signing field validation.
//! Page boxes/rotation must be supplied by the trusted PDF parser, not the UI.
//! This module never modifies PDF bytes or grants access to a signature image.
use crate::evidence::{Rect, Rotation};
use finance_shared::ids::ResourceId;
use std::collections::BTreeSet;

const SCALE: i64 = 1_000_000;
const LIMIT: i64 = 100_000_000;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    InvalidBox,
    InvalidPage,
    OutsidePage,
    Precision,
    DuplicateField,
    WrongParticipant,
    InvalidManifest,
    Sealed,
}

/// Unrotated PDF user-space rectangle, bottom-left origin. Values are
/// thousandths of a PDF user-space unit, not CSS pixels or physical mm.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct BoxRect {
    left: i64,
    bottom: i64,
    right: i64,
    top: i64,
}

impl BoxRect {
    pub fn new(left: i64, bottom: i64, right: i64, top: i64) -> Result<Self, Error> {
        if left >= right
            || bottom >= top
            || [left, bottom, right, top]
                .iter()
                .any(|v| !(-LIMIT..=LIMIT).contains(v))
        {
            return Err(Error::InvalidBox);
        }
        Ok(Self {
            left,
            bottom,
            right,
            top,
        })
    }

    pub fn coordinates(self) -> [i64; 4] {
        [self.left, self.bottom, self.right, self.top]
    }

    pub fn contains(self, other: Self) -> bool {
        self.left <= other.left
            && self.bottom <= other.bottom
            && self.right >= other.right
            && self.top >= other.top
    }

    pub fn overlaps(self, other: Self) -> bool {
        self.left < other.right
            && other.left < self.right
            && self.bottom < other.top
            && other.bottom < self.top
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct PageGeometry {
    crop: BoxRect,
    rotation: Rotation,
}

fn scaled(value: i64, extent: i64) -> i64 {
    // Both operands are bounded; round to nearest with ties upwards.
    (value * extent + SCALE / 2) / SCALE
}

fn normalized(value: i64, extent: i64) -> u32 {
    ((value * SCALE + extent / 2) / extent) as u32
}

impl PageGeometry {
    pub fn new(media: BoxRect, crop: BoxRect, rotation: Rotation) -> Result<Self, Error> {
        if !media.contains(crop) {
            return Err(Error::OutsidePage);
        }
        Ok(Self { crop, rotation })
    }

    /// Input is relative to the rendered crop box with the effective
    /// clockwise rotation (page rotation plus viewer rotation).
    pub fn display_to_pdf(self, displayed: Rect) -> Result<BoxRect, Error> {
        let inverse = match self.rotation {
            Rotation::R0 => Rotation::R0,
            Rotation::R90 => Rotation::R270,
            Rotation::R180 => Rotation::R180,
            Rotation::R270 => Rotation::R90,
        };
        let [x0, y0, x1, y1] = displayed.rotate(inverse).coordinates().map(i64::from);
        let c = self.crop;
        let width = c.right - c.left;
        let height = c.top - c.bottom;
        BoxRect::new(
            c.left + scaled(x0, width),
            c.top - scaled(y1, height),
            c.left + scaled(x1, width),
            c.top - scaled(y0, height),
        )
        .map_err(|_| Error::Precision)
    }

    pub fn pdf_to_display(self, field: BoxRect) -> Result<Rect, Error> {
        if !self.crop.contains(field) {
            return Err(Error::OutsidePage);
        }
        let c = self.crop;
        let width = c.right - c.left;
        let height = c.top - c.bottom;
        let unrotated = Rect::new(
            normalized(field.left - c.left, width),
            normalized(c.top - field.top, height),
            normalized(field.right - c.left, width),
            normalized(c.top - field.bottom, height),
        )
        .map_err(|_| Error::Precision)?;
        Ok(unrotated.rotate(self.rotation))
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Kind {
    Signature,
    Initials,
    FullName,
    JobTitle,
    SigningDate,
    Text,
    Checkbox,
    OrganizationStamp,
    Qr,
    ReadOnly,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Field {
    pub id: ResourceId,
    pub document: ResourceId,
    pub participant: ResourceId,
    pub page: u32,
    pub rectangle: BoxRect,
    pub kind: Kind,
    pub required: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Overlap {
    pub first: ResourceId,
    pub second: ResourceId,
}

/// Validate one document against its exact page geometry and participant
/// inventory. Overlaps are explicit review findings, not auto-corrections.
pub fn validate_fields(
    document: ResourceId,
    pages: &[PageGeometry],
    participants: &[ResourceId],
    fields: &[Field],
) -> Result<Vec<Overlap>, Error> {
    if pages.is_empty()
        || pages.len() > 200
        || fields.len() > 512
        || participants.is_empty()
        || participants.len() > 256
    {
        return Err(Error::InvalidManifest);
    }
    let members: BTreeSet<_> = participants.iter().copied().collect();
    if members.len() != participants.len() {
        return Err(Error::InvalidManifest);
    }
    let mut ids = BTreeSet::new();
    let mut overlaps = Vec::new();
    for (index, field) in fields.iter().enumerate() {
        if field.document != document {
            return Err(Error::InvalidManifest);
        }
        if !ids.insert(field.id) {
            return Err(Error::DuplicateField);
        }
        if !members.contains(&field.participant) {
            return Err(Error::WrongParticipant);
        }
        let page = field
            .page
            .checked_sub(1)
            .and_then(|p| pages.get(p as usize))
            .ok_or(Error::InvalidPage)?;
        page.pdf_to_display(field.rectangle)?;
        for previous in &fields[..index] {
            if previous.page == field.page && previous.rectangle.overlaps(field.rectangle) {
                overlaps.push(Overlap {
                    first: previous.id,
                    second: field.id,
                });
            }
        }
    }
    Ok(overlaps)
}

/// Layout mutation is distinct from fulfilling a permitted signature field.
/// A sealed manifest cannot be changed even by its owner.
pub fn authorize_layout_edit(
    sealed: bool,
    actor_participant: ResourceId,
    field: Field,
) -> Result<(), Error> {
    if sealed {
        return Err(Error::Sealed);
    }
    if actor_participant != field.participant {
        return Err(Error::WrongParticipant);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn id(n: u128) -> ResourceId {
        ResourceId::try_from(Uuid::from_u128(n)).unwrap()
    }

    #[test]
    fn crop_origin_and_rotation_roundtrip() {
        let media = BoxRect::new(-20_000, -40_000, 620_000, 840_000).unwrap();
        let crop = BoxRect::new(10_000, 20_000, 610_000, 820_000).unwrap();
        let pdf = BoxRect::new(70_000, 100_000, 190_000, 260_000).unwrap();
        for rotation in [Rotation::R0, Rotation::R90, Rotation::R180, Rotation::R270] {
            let geometry = PageGeometry::new(media, crop, rotation).unwrap();
            let display = geometry.pdf_to_display(pdf).unwrap();
            assert_eq!(geometry.display_to_pdf(display), Ok(pdf));
        }
        let geometry = PageGeometry::new(media, crop, Rotation::R90).unwrap();
        assert_eq!(
            geometry.pdf_to_display(pdf).unwrap().coordinates(),
            [100_000, 100_000, 300_000, 300_000]
        );
    }

    #[test]
    fn invalid_crop_and_tiny_field_rejected() {
        let media = BoxRect::new(0, 0, 100, 100).unwrap();
        let outside = BoxRect::new(-1, 0, 100, 100).unwrap();
        assert_eq!(
            PageGeometry::new(media, outside, Rotation::R0),
            Err(Error::OutsidePage)
        );
        let geometry = PageGeometry::new(media, media, Rotation::R0).unwrap();
        assert_eq!(
            geometry.display_to_pdf(Rect::new(0, 0, 1, 1).unwrap()),
            Err(Error::Precision)
        );
    }

    #[test]
    fn field_inventory_and_immutable_layout() {
        let box_rect = BoxRect::new(0, 0, 100_000, 100_000).unwrap();
        let geometry = PageGeometry::new(box_rect, box_rect, Rotation::R0).unwrap();
        let field = Field {
            id: id(1),
            document: id(2),
            participant: id(3),
            page: 1,
            rectangle: BoxRect::new(10_000, 20_000, 30_000, 40_000).unwrap(),
            kind: Kind::Signature,
            required: true,
        };
        let next = Field { id: id(4), ..field };
        assert_eq!(
            validate_fields(id(2), &[geometry], &[id(3)], &[field, next])
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            validate_fields(id(2), &[geometry], &[id(3)], &[field, field]),
            Err(Error::DuplicateField)
        );
        assert_eq!(
            validate_fields(id(2), &[geometry], &[id(4)], &[field]),
            Err(Error::WrongParticipant)
        );
        assert_eq!(
            authorize_layout_edit(true, id(3), field),
            Err(Error::Sealed)
        );
        assert_eq!(
            authorize_layout_edit(false, id(4), field),
            Err(Error::WrongParticipant)
        );
    }
}
